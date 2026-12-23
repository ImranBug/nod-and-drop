// Live deck alignment: plays a keys-only set on a stub server in headless Chromium, in real time, and reports how far apart the two
// decks' kicks sit through every mix (from the parts of the beatsync harness that fixed the off-beat bug, S, 18 Dec 2026).
//   URL=http://localhost:5324/ node test/live-sync.mjs [minutes=8] [outdir] [--style psy] [--no-keys | --keys 40:ArrowRight,90:Space,...]
// The page runs with ?debug, so the engine exposes window.__dj (decks, clocks, mix, bars). A meter from dj-sound.js listens to each deck
// before its fader, so a muted deck is measured too, and folds its kick's click on the master clock once per bar (the last 2 bars).
// Keys: → is pressed whenever 20 s have passed since the last mix (an asked-for mix is a blend, shorter than the DJ's own). --no-keys
// (with 8+ minutes) leaves the DJ alone; --keys presses each key once, at that many seconds into the set: ArrowRight (next), ArrowUp
// (more), ArrowDown (change) or Space (skip: a cut). A blend is measured per bar, deck against deck; a cut by the new deck's kicks in the
// 8 bars after it against the old deck's in the 8 bars before. Bars without a clear, steady kick (a break's percussion) are counted as
// not measured. Also reported: bars the scheduler committed late and main-thread long tasks. A large spread can also be a record whose
// own tempo moves: check it against its sidecar. Exit code 1 if a bar is more than 5 ms apart or no mix could be measured. Never 5310.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const argv = process.argv.slice(2), opt = f => argv.includes(f) ? argv[argv.indexOf(f) + 1] : null, pos = argv.filter((a, i) => !a.startsWith('--') && !['--style', '--keys'].includes(argv[i - 1])), minutes = +(pos[0] || 8), out = pos[1] || path.join(os.tmpdir(), 'live-sync');
const keys = opt('--keys')?.split(',').map(s => s.split(':')).map(([s, k]) => [+s, k]).sort((a, b) => a[0] - b[0]);
if (keys?.some(([s, k]) => !(s >= 0) || !/^(Arrow(Right|Up|Down)|Space)$/.test(k))) throw new Error('--keys takes seconds:ArrowRight|ArrowUp|ArrowDown|Space, separated by commas');
const url = new URL(process.env.URL || 'http://localhost:5311/'); if (url.port === '5310') throw new Error('5310 is the live app: use a stub server');
const t0 = Date.now(), say = (...a) => console.log(String(Math.round((Date.now() - t0) / 1000)).padStart(4) + 's', ...a), med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), page = await browser.newPage({ viewport: { width: 1280, height: 800 } }), errors = [];
page.on('pageerror', e => errors.push(e.stack || e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(new URL('dj.html?debug', url).href);
const style = opt('--style'); if (style) await page.check(`input[value=${style}]`).catch(() => say('no style', style));
await page.click('#start');
await page.waitForFunction(() => window.__dj?.decks.some(d => d.playing), null, { timeout: 120000 });
await page.evaluate(async () => {
  const S = await import('/dj-sound.js'), dj = window.__dj, L = window.__ls = { bars: [], mixes: new Map(), long: [] };
  const beatAt = t => { let c = dj.clocks[0]; for (const k of dj.clocks) if (k.t <= t) c = k; return c.beat + (t - c.t) * c.bpm / 60; };
  const m = S.createMeter(dj.ctx, beatAt); if (!m.node) throw new Error('no meter worklet');
  dj.decks.forEach((d, i) => d.ch.input.connect(m.node, 0, 1 + i)); m.on(b => L.bars.push(b));
  setInterval(() => { const x = dj.mix; if (x && !L.mixes.has(x.beat)) L.mixes.set(x.beat, { beat: x.beat, L: x.L, type: x.type, kind: x.kind || null, f: x.from, from: dj.decks[x.from].track?.id, to: dj.decks[x.to].track?.id }); }, 100);
  new PerformanceObserver(l => { for (const e of l.getEntries()) L.long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true });
});
let lastMix = 0, seen = 0; const tSet = Date.now(), press = async (k, lead) => { await page.keyboard.press(k); say('pressed', k + ', playing', lead); };
while (Date.now() - t0 < minutes * 60e3) {
  await page.waitForTimeout(1000);
  const s = await page.evaluate(() => ({ mix: !!window.__dj.mix, mixes: window.__ls.mixes.size, t: window.__dj.ctx.currentTime, lead: window.__dj.decks.find(d => d.playing)?.track?.title })).catch(() => null);
  if (!s) break; if (s.mixes !== seen || s.mix) { seen = s.mixes; lastMix = s.t; }
  if (keys) while (keys.length && Date.now() - tSet >= keys[0][0] * 1000) await press(keys.shift()[1], s.lead);
  else if (!argv.includes('--no-keys') && s.t - lastMix > 20) { lastMix = s.t; await press('ArrowRight', s.lead); }
}
const R = await page.evaluate(() => ({ bars: window.__ls.bars, mixes: [...window.__ls.mixes.values()], long: window.__ls.long, sched: window.__dj.bars.map(([T, now]) => T - now), errors: [] }));
await browser.close();
const mixes = R.mixes.map(m => {
  const cut = m.type === 'cut', Q = m.beat, a = cut && med(R.bars.filter(x => 4 * x.bar >= Q - 36 && 4 * x.bar + 4 <= Q && x.fronts[m.f] != null).map(x => x.fronts[m.f]));   // a fold covers the bar and the one before
  const b = R.bars.filter(x => cut ? 4 * x.bar - 4 >= Q && 4 * x.bar - 4 < Q + 32 : 4 * x.bar >= Q && 4 * x.bar < Q + 4 * m.L), sp = b.map(x => !cut ? x.spreadMs : a == null || x.fronts[1 - m.f] == null ? null : +Math.abs(x.fronts[1 - m.f] - a).toFixed(1)).filter(v => v != null);
  return { ...m, bars: b.length, bars_measured: sp.length, spread_median_ms: sp.length ? med(sp) : null, spread_max_ms: sp.length ? Math.max(...sp) : null, fronts_ms: b.map(x => x.fronts.map(v => v && +v.toFixed(1))), pass: sp.length ? Math.max(...sp) <= 5 : null };
});
const late = R.sched.filter(s => s < 0).length, res = { url: url.href, minutes, mixes, late_bars: late, bars: R.sched.length, min_slack_ms: R.sched.length ? Math.round(Math.min(...R.sched) * 1000) : null, long_tasks: R.long.length, long_task_max_ms: Math.max(0, ...R.long), page_errors: errors.slice(0, 5) };
for (const m of mixes) say(`${m.type}${m.kind ? '/' + m.kind : ''} ${m.from} -> ${m.to} (${m.L} bars): ${m.bars_measured ? `deck spread median ${m.spread_median_ms} ms, worst ${m.spread_max_ms} ms over ${m.bars_measured} of ${m.bars} bars${m.bars > m.bars_measured ? ' (the rest have no steady kick to time)' : ''}` : 'NOT MEASURED (no steady kick on both decks)'}${m.pass === false ? '  <-- over 5 ms' : ''}`);
say(`bars scheduled late: ${late} of ${R.sched.length} (least slack ${res.min_slack_ms} ms); long tasks ${R.long.length}, longest ${res.long_task_max_ms} ms; page errors ${errors.length ? errors.slice(0, 2).join(' | ') : 'none'}`);
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'live-sync.json'), JSON.stringify(res, null, 1)); say('report', path.join(out, 'live-sync.json'));
if (mixes.some(m => m.pass === false) || !mixes.some(m => m.pass)) process.exitCode = 1;
