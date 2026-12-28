// The render-size governor against pretend graphics cards: ns of work a pixel, with and without the browser's GPU timer.
import test from 'node:test'; import assert from 'node:assert/strict';
import { governor, pace } from '../public/dj-visuals.js';

function run(ns, { timer = true, px = 8e5, dpr = 1, secs = 25 } = {}) {
  let last = 0, k = 1; const gl = { SIGNALED: 1, isContextLost: () => false, fenceSync: () => ({}), deleteSync() {}, getSyncParameter: () => 1, createQuery: () => ({}), beginQuery(_, q) { q.ms = 0; gl.q = q; }, endQuery() { gl.q.ms = last; }, deleteQuery() {}, getParameter: () => false,
    QUERY_RESULT: 1, QUERY_RESULT_AVAILABLE: 2, getQueryParameter: (q, w) => w === 2 ? true : q.ms * 1e6, getExtension: () => timer ? {} : null };
  pace.ms = 12; pace.load = 0; const g = governor(2.5e6); g.init(gl); let t = 0, dt = 1 / 60, worst = 0, busy = 0, all = 0;
  while (t < secs) { k = g.scale(Math.min(.1, dt), px, dpr); last = ns * px * k * k / 1e6; g.begin(); g.end(); worst = Math.max(worst, last); pace.ms = Math.max(12, pace.load); dt = Math.max(Math.ceil(Math.max(last, pace.ms) / 16.7) / 60, 1 / 60); t += dt; if (t > secs - 5) { busy += last; all += dt * 1000; } }
  return { k, worst, share: busy / all };
}
test('a strong card gets the full size within seconds', () => { assert.equal(run(4, { secs: 4 }).k, 1); assert.equal(run(4, { timer: false, px: 2e6, dpr: 2 }).k, 1); });
test('a weak card is never handed a slow frame, and keeps half its time for the rest of the computer', () => {
  for (const ns of [20, 50, 100, 200, 400, 2000]) { const r = run(ns); assert.ok(r.share < .55, `${ns} ns: ${JSON.stringify(r)}`); assert.ok(r.worst < Math.max(12, ns * .27), `${ns} ns: ${JSON.stringify(r)}`); }
  assert.ok(run(100, { timer: false }).share < .9);
});
