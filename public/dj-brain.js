// The DJ brain: a small neural network that learns one listener from their key presses against their face and music numbers.
// No imports, no DOM: it runs in the browser and in Node tests. Inputs are plain numbers; NaN means "not measured".
// Shape: F inputs -> 16 tanh -> 2 sigmoid outputs (0 = like, 1 = move on). It learns online, one key press at a time,
// and replays a bounded buffer of past examples so old sets are not forgotten.
export const VERSION = 1;
const H = 16, CAP = 2000, NMAX = 5000, STEPS = 32, BATCH = 32;
const LR = 0.01, BETA1 = 0.9, BETA2 = 0.999, EPS = 1e-8, L2 = 1e-3;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sigmoid = a => 1 / (1 + Math.exp(-a));
const HEADS = ['like', 'move'];

// saved: what toJSON() gave last time (or null). features: input names, in order. rnd: a random source (seeded in tests).
export function createBrain(saved, features, rnd = Math.random) {
  const F = features.length;
  const arr = (v, n) => Array.isArray(v) && v.length === n;     // real arrays only: an object with a length would slip through
  const fits = !!saved && saved.version === VERSION && Array.isArray(saved.features) && saved.features.join() === features.join() && saved.hidden === H
    && arr(saved.w1, H * F) && arr(saved.b1, H) && arr(saved.w2, 2 * H) && arr(saved.b2, 2)
    && arr(saved.norm?.n, F) && arr(saved.norm.mean, F) && arr(saved.norm.m2, F);
  const s = fits ? saved : null;
  const glorot = Math.sqrt(6 / (F + H));
  const w1 = s ? Float32Array.from(s.w1) : Float32Array.from({ length: H * F }, () => (rnd() * 2 - 1) * glorot);
  const b1 = s ? Float32Array.from(s.b1) : new Float32Array(H);
  const w2 = s ? Float32Array.from(s.w2) : new Float32Array(2 * H);   // zero output weights: an untrained brain says exactly 0.5
  const b2 = s ? Float32Array.from(s.b2) : new Float32Array(2);
  // Running mean and spread of each input, so each listener's own scale is what counts. n is per input because some inputs are often NaN.
  const nn = s ? Float64Array.from(s.norm.n) : new Float64Array(F);
  const mean = s ? Float64Array.from(s.norm.mean) : new Float64Array(F);
  const m2 = s ? Float64Array.from(s.norm.m2) : new Float64Array(F);
  const blank = () => ({ pos: 0, neg: 0, hits: 0, tries: 0 });
  const count = s?.count ? { presses: s.count.presses || 0, like: { ...blank(), ...s.count.like }, move: { ...blank(), ...s.count.move } }
    : { presses: 0, like: blank(), move: blank() };
  const unNull = x => x.map(v => v === null ? NaN : +v);
  const buffer = s ? (Array.isArray(s.buffer) ? s.buffer : []).filter(e => arr(e?.x, F) && arr(e.y, 2)).map(e => ({ x: unNull(e.x), y: [e.y?.[0] ?? null, e.y?.[1] ?? null], w: +e.w || 0, k: e.k })) : [];
  const reset = !!saved && !fits;

  // Adam's memory lives only in this tab; a fresh start each set is fine.
  const params = [w1, b1, w2, b2], grads = params.map(p => new Float64Array(p.length));
  const am = params.map(p => new Float64Array(p.length)), av = params.map(p => new Float64Array(p.length));
  let t = 0;

  function standard(x) {
    const z = new Float64Array(F);
    for (let i = 0; i < F; i++) {
      const v = x[i];
      if (!Number.isFinite(v) || nn[i] < 2) continue;
      z[i] = clamp((v - mean[i]) / Math.max(Math.sqrt(m2[i] / (nn[i] - 1)), 0.01), -4, 4);
    }
    return z;
  }
  function forward(z) {
    const h = new Float64Array(H), a = [b2[0], b2[1]];
    for (let j = 0; j < H; j++) {
      let s = b1[j];
      for (let i = 0; i < F; i++) s += w1[j * F + i] * z[i];
      h[j] = Math.tanh(s);
      a[0] += w2[j] * h[j]; a[1] += w2[H + j] * h[j];
    }
    return { h, a, p: a.map(sigmoid) };
  }

  // Update the running stats with one bar's input. Welford; once n reaches NMAX it stops growing and acts as a moving average.
  function observe(x) {
    for (let i = 0; i < F; i++) {
      const v = x[i];
      if (!Number.isFinite(v)) continue;
      if (nn[i] < NMAX) nn[i]++; else m2[i] *= 1 - 1 / nn[i];
      const d = v - mean[i];
      mean[i] += d / nn[i];
      m2[i] += d * (v - mean[i]);
    }
  }

  function predict(x) { const { p } = forward(standard(x)); return { like: p[0], move: p[1] }; }

  // One gradient step (Adam) on a minibatch of buffer entries. Weighted cross-entropy per head, skipped where the label is null.
  function step(batch) {
    for (const g of grads) g.fill(0);
    const [gw1, gb1, gw2, gb2] = grads;
    for (const e of batch) {
      const z = standard(e.x), { h, p } = forward(z), g = [0, 0];
      for (let o = 0; o < 2; o++) if (e.y[o] !== null) g[o] = e.w * (p[o] - e.y[o]) / batch.length;
      if (!g[0] && !g[1]) continue;
      gb2[0] += g[0]; gb2[1] += g[1];
      for (let j = 0; j < H; j++) {
        gw2[j] += g[0] * h[j]; gw2[H + j] += g[1] * h[j];
        const d = (g[0] * w2[j] + g[1] * w2[H + j]) * (1 - h[j] * h[j]);
        if (!d) continue;
        gb1[j] += d;
        for (let i = 0; i < F; i++) gw1[j * F + i] += d * z[i];
      }
    }
    for (let i = 0; i < w1.length; i++) gw1[i] += L2 * w1[i];
    for (let i = 0; i < w2.length; i++) gw2[i] += L2 * w2[i];
    t++;
    const c1 = 1 - BETA1 ** t, c2 = 1 - BETA2 ** t;
    params.forEach((P, k) => {
      const G = grads[k], M = am[k], V = av[k];
      for (let i = 0; i < P.length; i++) {
        M[i] = BETA1 * M[i] + (1 - BETA1) * G[i];
        V[i] = BETA2 * V[i] + (1 - BETA2) * G[i] * G[i];
        P[i] -= LR * (M[i] / c1) / (Math.sqrt(V[i] / c2) + EPS);
      }
    });
  }

  // One key press. examples: [{ x, like: 0|1|null, move: 0|1|null, w, k }], newest first. Returns whether the brain
  // had guessed this press right before learning from it (null for a head with no label).
  function learn(examples) {
    const hit = { like: null, move: null };
    if (!examples?.length) return hit;
    const p = predict(examples[0].x);
    for (const head of HEADS) {
      const y = examples[0][head];
      if (y === null || y === undefined) continue;
      const c = count[head];
      c.tries++;
      hit[head] = (p[head] > 0.5) === (y === 1);
      if (hit[head]) c.hits++;
      if (y === 1) c.pos++; else c.neg++;
    }
    count.presses++;
    // A later press relabels the same bar: drop old entries with the same k, then add, keeping the newest CAP.
    const fresh = examples.map(e => ({ x: Array.from(e.x, Number), y: [e.like ?? null, e.move ?? null], w: e.w ?? 1, k: e.k }));
    const keys = new Set(fresh.map(e => e.k));
    for (let i = buffer.length - 1; i >= 0; i--) if (keys.has(buffer[i].k)) buffer.splice(i, 1);
    buffer.push(...fresh);
    if (buffer.length > CAP) buffer.splice(0, buffer.length - CAP);
    for (let n = 0; n < STEPS; n++) {
      const batch = buffer.length <= BATCH ? buffer : fresh.slice(0, BATCH);
      while (batch.length < BATCH && batch !== buffer) batch.push(buffer[Math.floor(rnd() * buffer.length)]);
      step(batch);
    }
    return hit;
  }

  // Which inputs push the guess right now: z_i times d(output before the sigmoid)/dz_i, per head. Largest first.
  function explain(x, n = 3) {
    const z = standard(x), { h } = forward(z);
    return features.map((name, i) => {
      const c = [0, 0];
      for (let j = 0; j < H; j++) {
        const d = (1 - h[j] * h[j]) * w1[j * F + i];
        c[0] += w2[j] * d; c[1] += w2[H + j] * d;
      }
      return { name, like: z[i] * c[0], move: z[i] * c[1] };
    }).sort((a, b) => Math.abs(b.like) + Math.abs(b.move) - Math.abs(a.like) - Math.abs(a.move)).slice(0, n);
  }

  // Confidence per head: grows with labelled presses, needs both answers seen, and needs it to have guessed better than chance.
  const conf = c => {
    const n = c.pos + c.neg;
    return n ? (1 - Math.exp(-n / 20)) * Math.min(1, 3 * Math.min(c.pos, c.neg) / n) * clamp(((c.hits + 1) / (c.tries + 2) - 0.5) / 0.3, 0, 1) : 0;
  };
  const info = () => ({ examples: buffer.length, presses: count.presses, conf: { like: conf(count.like), move: conf(count.move) }, reset });

  const r3 = v => Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
  const toJSON = () => ({
    version: VERSION, features: [...features], hidden: H,
    w1: Array.from(w1), b1: Array.from(b1), w2: Array.from(w2), b2: Array.from(b2),
    norm: { n: Array.from(nn), mean: Array.from(mean), m2: Array.from(m2) },
    count: { presses: count.presses, like: { ...count.like }, move: { ...count.move } },
    buffer: buffer.map(e => ({ x: e.x.map(r3), y: [...e.y], w: e.w, k: e.k })),
  });

  return { observe, predict, learn, explain, info, toJSON };
}

// What a final key teaches: [like, move] labels and a weight scale. Labels apply to the newest bars before the press, newest strongest.
export const LABELS = { UP: [1, 0, 1], NEXT: [1, 1, 1], DOWN: [0, null, 1], SKIP: [0, null, 1.5] };
export const RECENT = [1, 0.75, 0.5, 0.25];

// The brain's own DJ move, or null. Pure, so the rules are tested in Node.
// g: { bar, last (the 4 newest readings), conf, auto, mixing, wanted, keyBar (any key or desk command), actBar, mixEnd,
//      groove, nearEnd (within 48 bars of the planned mix), loopSafe (an extend can't turn into a cut), extended (this record was extended already) }
export function decide(g) {
  const { bar, last, conf: c } = g;
  if (!g.auto || g.mixing || g.wanted || bar - g.keyBar < 32 || bar - g.actBar < 32 || last.length < 4 || last[0].bar !== bar - 3) return null;
  if (last[0].bar - 4 < g.mixEnd) return null;                    // its face window must start after the last mix ended, on this record alone
  if (c.like >= 0.5 && last.every(p => p.like < 0.3)) return 'short';
  if (c.move >= 0.5 && last.every(p => p.move > 0.7)) return 'blend';
  if (c.like >= 0.5 && last.every(p => p.like > 0.75) && g.groove && g.nearEnd && g.loopSafe && !g.extended) return 'extend';
  return null;
}
