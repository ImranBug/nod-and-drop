// Spend ledger + hard cap. Every paid call goes through paid(); nothing else may touch a paid API.
import fs from 'node:fs'; import path from 'node:path';

export const CAP = 30;
// Budget lines inside the $30 (DJ-PLAN §10, 18 Dec 2026): dj = the user's live Astra sets, gfx = 3D graphics critique,
// dev = Astra for build QA, crate = Lyria records. A call that names a budget not listed here is refused; a call with no budget passes.
export const BUDGETS = { dj: 10, gfx: 5, dev: 2.20, crate: 3.80 };
export const SONG = 0.10;                                          // lyria-4, per request, any length (checked 17 Dec 2026)
const P = { in: 8e-6, cached: 0.4e-6, write: 10e-6, out: 40e-6 };  // gpt-6.3-astra Standard, <272k input (checked 17 Dec 2026)

export function astraCost(u) {
  const d = u.input_tokens_details || {}, cached = d.cached_tokens || 0, write = d.cache_write_tokens || 0;
  return (u.input_tokens - cached - write) * P.in + cached * P.cached + write * P.write + u.output_tokens * P.out;
}
export const astraEstimate = (inTok, maxOut) => inTok * P.write + maxOut * P.out;   // worst case

export function openLedger(file) {
  let spent = 0, by = {}, reserved = 0, bad = 0, nl = ''; const held = {}, add = (o, k, x) => { if (k) o[k] = (o[k] || 0) + x; };
  // Re-summed from the file before every check, so spending by other processes (the server, test scripts, other agents) counts.
  // ponytail: a whole-file parse per call (~1 ms at 350 lines); keep a byte offset if it grows past ~10k lines. Two processes
  // checking in the same millisecond can still both pass: there is no file lock.
  // A line that doesn't parse or has no numeric cost (a crashed write, a full disk, a hand edit) is skipped and remembered in `bad`:
  // the total is then unknown, so paid() refuses every call until the line is fixed, while status and free use keep working.
  const load = () => {
    spent = 0; by = {}; bad = 0; const s = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''; nl = s && !s.endsWith('\n') ? '\n' : '';
    for (const [i, l] of s.split('\n').entries()) if (l.trim()) {
      let e; try { e = JSON.parse(l); } catch { /* bad */ }
      if (Number.isFinite(e?.cost)) { spent += e.cost; add(by, e.budget, e.cost); } else bad ||= i + 1;
    }
  };
  const log = e => {
    load(); spent += e.cost; add(by, e.budget, e.cost);
    fs.appendFileSync(file, nl + JSON.stringify({ ts: new Date().toISOString(), ...e, cost: +e.cost.toFixed(6), running_total: +spent.toFixed(6) }) + '\n');
  };
  return {
    get spent() { load(); return spent; },
    spentOn: b => (load(), by[b] || 0),
    // fn returns {cost, usage, result}. An error with .unbilled means the API rejected the call; any other
    // failure (timeout, dropped connection) may have been billed, so it is logged at the full estimate.
    async paid(estimate, meta, fn) {
      const b = meta.budget;
      if (b && !Object.hasOwn(BUDGETS, b)) throw Object.assign(new Error(`Unknown budget "${b}": add it to BUDGETS in ledger.mjs first.`), { status: 402 });
      load();
      if (bad) throw Object.assign(new Error(`Budget stop: line ${bad} of ${path.basename(file)} can't be read, so the total spent is unknown. Fix or remove that line to allow paid calls again.`), { status: 402 });
      // 1e-9: sums of 0.1 round up, which refused the call that exactly fills a line. "!(<=)" also refuses an estimate that isn't a number.
      if (!(spent + reserved + estimate <= CAP + 1e-9))
        throw Object.assign(new Error(`Budget stop: $${spent.toFixed(2)} spent and the next call could cost up to $${estimate.toFixed(2)}, which might cross the $${CAP} cap.`), { status: 402 });
      if (b && (by[b] || 0) + (held[b] || 0) + estimate > BUDGETS[b] + 1e-9)
        throw Object.assign(new Error(`Budget stop: $${(by[b] || 0).toFixed(2)} of the $${BUDGETS[b]} ${b} budget spent and the next call could cost up to $${estimate.toFixed(2)}.`), { status: 402 });
      reserved += estimate; add(held, b, estimate); let logged = false;
      try {
        let { cost, usage, result } = await fn(); if (!Number.isFinite(cost)) cost = estimate;   // a missing usage must never switch the cap off
        log({ ...meta, usage, estimate: +estimate.toFixed(4), cost }); logged = true;
        return { result, cost, usage };
      } catch (e) {
        log({ ...meta, error: String(e.message).slice(0, 300), assumed: !e.unbilled, cost: e.unbilled ? 0 : estimate }); logged = true;
        throw e;
      } finally { if (logged) { reserved -= estimate; add(held, b, -estimate); } }   // a spend that could not be written down stays reserved until a restart
    },
  };
}
