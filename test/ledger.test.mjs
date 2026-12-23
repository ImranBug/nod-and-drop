// The ledger across processes: each openLedger() re-reads the file before every paid call, so separate processes share one cap.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { openLedger, CAP, BUDGETS } from '../ledger.mjs';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mtl-')), 'ledger.jsonl'), call = c => async () => ({ cost: c });

test("a second ledger on the same file sees the first one's spending before each call", async () => {
  const f = tmp(), A = openLedger(f), B = openLedger(f);
  await A.paid(1.5, { budget: 'dev' }, call(1.5));
  assert.equal(B.spentOn('dev'), 1.5);
  await assert.rejects(B.paid(0.8, { budget: 'dev' }, call(0.1)), { status: 402 });    // 1.5 + 0.8 > dev 2.20, seen only through the re-read
  await B.paid(0.6, { budget: 'dev' }, call(0.6));
  assert.equal(+A.spentOn('dev').toFixed(6), 2.1);
});
test('an unknown budget is refused; a call with no budget passes', async () => {
  const L = openLedger(tmp()); let ran = 0;
  await assert.rejects(L.paid(0.01, { budget: 'devv' }, async () => { ran++; return { cost: 0.01 }; }), /Unknown budget/);
  await assert.rejects(L.paid(0.01, { budget: 'toString' }, call(0.01)), /Unknown budget/);
  await L.paid(0.01, {}, call(0.01)); await L.paid(0.01, { api: 'lyria-4' }, call(0.01));
  assert.equal(ran, 0); assert.equal(+L.spent.toFixed(6), 0.02);
  assert.deepEqual(BUDGETS, { dj: 10, gfx: 5, dev: 2.20, crate: 3.80 });
});
test('the $30 cap holds across ledgers on one file', async () => {
  const f = tmp(), A = openLedger(f), B = openLedger(f);
  await A.paid(CAP - 0.5, {}, call(CAP - 0.5));
  await assert.rejects(B.paid(0.6, {}, call(0.6)), { status: 402 });
  await B.paid(0.4, {}, call(0.4));
  await assert.rejects(A.paid(0.2, {}, call(0.2)), { status: 402 });                  // A saw B's 0.4 too
  assert.equal(+openLedger(f).spent.toFixed(6), CAP - 0.1);
});
test('a line that cannot be read stops paid calls, not the reader', async () => {
  for (const bad of ['{"cost":0.5,"budg', '{"api":"x"}', '{"cost":"0.1"}', 'null']) {
    const f = tmp(); fs.writeFileSync(f, '{"cost":1,"budget":"dj"}\n'); const L = openLedger(f); fs.appendFileSync(f, bad); let ran = 0;
    assert.equal(L.spent, 1); assert.equal(L.spentOn('dj'), 1); assert.equal(openLedger(f).spent, 1);            // status still answers
    await assert.rejects(L.paid(0.1, {}, async () => { ran++; return { cost: 0.1 }; }), { status: 402, message: /line 2 of/ }); assert.equal(ran, 0);
    fs.writeFileSync(f, '{"cost":1,"budget":"dj"}\n'); await L.paid(0.1, {}, call(0.1)); assert.equal(+L.spent.toFixed(6), 1.1);   // fixed by hand: calls work again
  }
});
test('a ledger that can be read but not written still holds the cap', async () => {
  const f = tmp(); fs.writeFileSync(f, `{"cost":${CAP - 1}}\n`); fs.chmodSync(f, 0o444); const L = openLedger(f); let ran = 0;
  for (let i = 0; i < 10; i++) await assert.rejects(L.paid(0.4, {}, async () => { ran++; return { cost: 0.4 }; }));
  assert.equal(ran, 2, 'the $1 left allows two calls of $0.40');
});
test('a call in flight while a line breaks is still logged, on its own line', async () => {
  const f = tmp(), L = openLedger(f);
  await L.paid(0.2, {}, async () => { fs.appendFileSync(f, '{"cost":0.5,"b'); return { cost: 0.2 }; });
  assert.equal(L.spent, 0.2); assert.equal(fs.readFileSync(f, 'utf8').trim().split('\n').length, 2);
});
test('the call that exactly fills a budget line or the cap passes, the next one does not', async () => {
  const f = tmp(), n = Math.round(BUDGETS.crate / 0.1); let L = openLedger(f);
  for (let i = 0; i < n; i++) await L.paid(0.1, { budget: 'crate' }, call(0.1));                                  // 38 x 0.1 sums to 3.8000000000000016
  await assert.rejects(L.paid(0.01, { budget: 'crate' }, call(0.01)), { status: 402 });
  const g = tmp(); fs.writeFileSync(g, `{"cost":${CAP - 0.3}}\n`); L = openLedger(g);
  for (let i = 0; i < 3; i++) await L.paid(0.1, {}, call(0.1));
  await assert.rejects(L.paid(0.01, {}, call(0.01)), { status: 402 }); await assert.rejects(L.paid(NaN, {}, call(0.01)), { status: 402 });
});
