// The public site has no server of its own: what server.mjs does on the owner's computer happens here, in the visitor's browser. site.mjs marks its page with
// <meta name="mtl-public">; without that mark none of this is used. Sets and the DJ brain are kept in IndexedDB; a browser that can't keep them just forgets.
import { passed, span } from './dj-setup.js'; import { store } from './dj-mine.js'; import { DJS } from './dj-booth-gl.js';
export const PUBLIC = !!globalThis.document?.querySelector('meta[name=mtl-public]'), KEEP = 30;

// Counting (Vercel Web Analytics): page visits and the few events below, without cookies and without names the visitor typed.
if (PUBLIC) window.va ??= (...a) => { (window.vaq ??= []).push(a); };
export const count = (name, data) => { if (PUBLIC) window.va('event', { name, data }); };
const used = new Set(); export const tally = feature => { if (!feature || used.has(feature)) return; used.add(feature); count('Feature used', { feature }); };   // once a visit: who uses what, not how often
// Time: minutes of music heard, told as each mark is passed (a page that is killed says nothing at the end), and how long the visit was, when it ends.
let heardMin = 0, left = false; export const heard = min => { for (const minutes of passed(heardMin, heardMin += min)) count('Listened', { minutes }); };
if (PUBLIC) addEventListener('pagehide', () => { if (!left) count('Visit ended', { length: span(performance.now() / 1000), played: heardMin > 0 }); left = true; });
// Feedback goes by mail. The address is in the public page only (site.mjs), so a copy of this project does not write to its author.
const mail = globalThis.document?.querySelector('meta[name=mtl-mail]')?.content;
if (mail) for (const a of document.querySelectorAll('.say')) { a.hidden = false; a.href = `mailto:${mail}?subject=${encodeURIComponent('Nod & Drop feedback')}`; a.addEventListener('click', () => { tally('Send feedback'); a.textContent = `Write to ${mail}`; }); }   // the address shows too: not every computer has a mail program

const sets = (mode, f) => store(mode, f, 'sets').catch(() => null), pad = n => String(n).padStart(2, '0');
const newId = (t = new Date()) => `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}-${crypto.randomUUID().slice(0, 4)}`;
const all = async () => ((await sets('readonly', s => s.getAll())) ?? []).filter(s => s.kind === 'dj').sort((a, b) => (a.id < b.id ? 1 : -1));
export async function here(url, method, body) {
  const [, , kind, id, act] = url.split('/').map(decodeURIComponent), lost = () => { throw new Error('No connection. Check your internet, then try again.'); };
  if (kind === 'crate') { const r = await fetch('/crate.json', { signal: AbortSignal.timeout(20000) }).catch(lost); return r.ok ? r.json() : lost(); }
  if (kind === 'status') { await fetch('/crate.json', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(10000) }).catch(lost); return { keys: {} }; }
  if (kind === 'sessions') return (await all()).map(s => ({ id: s.id, kind: 'dj', pieces: s.segments.filter(Boolean).length }));
  if (kind === 'dj' && !id) {
    const s = { id: newId(), kind: 'dj', persona: body.persona, segments: [] }, dj = body.persona == null ? 'General DJ' : Object.values(DJS).some(d => !d.mine && d.name === body.persona) ? body.persona : 'Own DJ'; await sets('readwrite', st => st.put(s));
    count('Set started', { dj }); for (const old of (await all()).slice(KEEP)) await sets('readwrite', st => st.delete(old.id)); return s;
  }
  if (kind === 'dj' && act === 'report') { await sets('readwrite', st => { st.get(id).onsuccess = e => { const s = e.target.result; if (!s) return; for (const x of body.segments) s.segments[x.seg] = x; st.put(s); }; }); return { read: null }; }
  if (kind === 'session' && method === 'DELETE') { await sets('readwrite', st => st.delete(id)); return { deleted: id }; }
  if (kind === 'session') { const s = await sets('readonly', st => st.get(id)); if (!s) throw Object.assign(new Error('That set is gone.'), { status: 404 }); return s; }
  if (kind === 'brain' && method === 'GET') return { brain: (await sets('readonly', st => st.get('brain')))?.brain ?? null };
  if (kind === 'brain') { await sets('readwrite', st => (method === 'DELETE' ? st.delete('brain') : st.put({ id: 'brain', brain: body }))); return { ok: true }; }
  if (kind === 'feedback') { count('Set marked', { mark: body.vibe, minutes: Math.round(body.minutes) }); return { ok: true }; }
  throw Object.assign(new Error('not found'), { status: 404 });
}
