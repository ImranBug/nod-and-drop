// Sound check for the DJ mixer (public/dj-sound.js + dj-limiter-worklet.js + dj-player-worklet.js) and for how the engine loads and stops
// records: headless Chromium, OfflineAudioContext, files from a small server of its own (any free port). Prints a table, exits 1 on a failed check.
//   node test/sound-check.mjs [wavDir]    also writes the 32-bar blend and the echo-out as blend.wav, echo.wav into wavDir
// Takes about 2 minutes (it decodes the whole crate).
// The loudness and true-peak meters here are written independently of dj-sound.js (BS.1770 48 kHz coefficients).
import { createRequire } from 'node:module'; import path from 'node:path'; import fs from 'node:fs'; import http from 'node:http';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.join(import.meta.dirname, '..'), wavDir = process.argv[2];
const TYPES = { '.js': 'text/javascript', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.html': 'text/html', '.json': 'application/json' };
const audioOf = (dir, id) => ['.flac', '.mp3'].map(x => `/${dir}/${id}${x}`).find(u => fs.existsSync(path.join(root, u)));
const crate = fs.readdirSync(path.join(root, 'crate')).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(root, 'crate', f))))
  .map(t => ({ ...t, url: audioOf('crate', t.id) })).filter(t => t.url);
const hq = audioOf('crate-hq', 'concrete') || audioOf('crate', 'concrete');   // a lossless record for the resampler and tone checks

// / is cross-origin isolated, as server.mjs makes the app's page (records in shared memory); /plain is not.
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(new URL(q.url, 'http://x').pathname), file = path.join(root, /^\/crate(-hq)?\//.test(u) ? '' : 'public', path.normalize(u)), page = u === '/' || u === '/plain';
  if (!page && !fs.existsSync(file)) return r.writeHead(404).end();
  r.writeHead(200, { 'Content-Type': page ? 'text/html' : TYPES[path.extname(file)] || 'application/octet-stream', ...(u !== '/plain' && { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }) });
  if (page) r.end('<!doctype html><title>sound check</title>'); else fs.createReadStream(file).pipe(r);
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), open = async at => { const p = await browser.newPage(); p.on('console', m => m.type() !== 'debug' && console.log('  [page]', m.text())); await p.goto(`http://127.0.0.1:${server.address().port}${at}`); return p; };

// The engine's own loading, on a live context: each way a record comes in must end with its samples readied exactly once, and with what
// was measured on them untouched. ready() twice, or not at all, is as loud as the music itself in the difference (about 0 dB).
const loads = async (at, t) => (await open(at)).evaluate(async t => {
  const E = await import('/dj-engine.js'), S = await import('/dj-sound.js'), ctx = new AudioContext({ latencyHint: 'playback' }), W = Worker, out = {}; let n = 0;
  const load = async t => { n++; return ctx.decodeAudioData(await (await fetch(t.url)).arrayBuffer()); }, raw = await load(t), chans = b => [...Array(b.numberOfChannels)].map((_, c) => b.getChannelData(c)), eng = await E.createDecks(ctx, { load });
  const an = JSON.stringify(E.analyse(chans(raw), raw.sampleRate, t.bpm)), trim = S.loudnessTrim(raw); for (const x of chans(raw)) S.ready(x, raw.sampleRate, t.own ? 0 : S.AIR_DB);
  const check = (name, x, want) => { let d = 0, e = 0; chans(x.buffer).forEach((y, c) => { const z = raw.getChannelData(c); for (let i = 0; i < y.length; i++) { d += (y[i] - z[i]) ** 2; e += z[i] ** 2; } }); out[name] = { off: 10 * Math.log10(d / e + 1e-20), same: JSON.stringify(x.an) === an && x.trim === trim, loads: n, want }; };
  const a = { ...t }; n = 0; await Promise.all([eng.prepare(a), eng.prepare(a)]); await eng.prepare(a); check('two calls at once', a, 1);
  a.buffer = null; n = 0; await eng.prepare(a); check('loaded again later', a, 1);
  globalThis.Worker = class { constructor() { throw new Error('no worker'); } }; const b = { ...t }; n = 0; await eng.prepare(b); check('worker does not start', b, 2);
  globalThis.Worker = class { terminate() {} postMessage(job) { for (const x of job.chans) S.ready(x.subarray(0, x.length >> 1), job.sr); setTimeout(() => this.onerror({})); } }; const c = { ...t }; n = 0; await eng.prepare(c); check('worker dies halfway', c, 2);
  globalThis.Worker = W; eng.stop(); await ctx.close(); return { isolated: crossOriginIsolated, ...out };
}, t);
const some = crate.find(t => t.id === 'concrete') || crate[0], loaded = { isolated: await loads('/', { ...some, own: !some.title }), plain: await loads('/plain', { ...some, own: !some.title }) }, page = await open('/');

const res = await page.evaluate(async ({ crate, hq, wantWav }) => {
  const S = await import('/dj-sound.js'), SR = 48000, out = {};
  const decode = async url => new OfflineAudioContext(2, 1, SR).decodeAudioData(await (await fetch(url)).arrayBuffer());
  const db = v => 20 * Math.log10(v), dbE = v => 10 * Math.log10(v);

  // --- frequency response of one channel strip (no master) for a given setup
  const response = async (setup, freqs) => {
    const N = 65536, ctx = new OfflineAudioContext(1, SR * 1.5 + N, SR), ch = S.createChannel(ctx, ctx.destination), imp = ctx.createBuffer(1, 1, SR), src = ctx.createBufferSource();
    imp.getChannelData(0)[0] = 1; src.buffer = imp; src.connect(ch.input); ch.fader.value = 1; setup(ch); src.start(1.5);
    const y = (await ctx.startRendering()).getChannelData(0).subarray(SR * 1.5);
    return freqs.map(f => { let re = 0, im = 0; const w = 2 * Math.PI * f / SR; for (let n = 0; n < N; n++) { re += y[n] * Math.cos(w * n); im -= y[n] * Math.sin(w * n); } return db(Math.hypot(re, im)); });
  };
  const freqs = Array.from({ length: 61 }, (_, i) => 30 * (16000 / 30) ** (i / 60));
  const flat = await response(() => {}, freqs);
  out.eqFlat = Math.max(...flat.map(Math.abs));
  const at = async (setup, f) => (await response(setup, [f]))[0];
  out.kills = { low50: await at(ch => ch.eq(0, -26, 0), 50), low80: await at(ch => ch.eq(0, -26, 0), 80), mid700: await at(ch => ch.eq(1, -26, 0), 700), high10k: await at(ch => ch.eq(2, -26, 0), 10000) };
  out.boost = { low50: await at(ch => ch.eq(0, 6, 0), 50), mid700: await at(ch => ch.eq(1, 6, 0), 700), high10k: await at(ch => ch.eq(2, 6, 0), 10000) };
  const back = async v => Math.max(...(await response(ch => { ch.filter(v, 0); ch.filter(0, 0.5); }, freqs)).map((x, i) => Math.abs(x - flat[i])));
  out.filterCentre = Math.max(await back(-0.8), await back(0.8));
  out.filterSweep = { lp_half_at_2k: await at(ch => ch.filter(-0.5, 0), 2000), lp_full_at_1k: await at(ch => ch.filter(-1, 0), 1000), hp_half_at_200: await at(ch => ch.filter(0.5, 0), 200), hp_full_at_1k: await at(ch => ch.filter(1, 0), 1000) };

  // --- the master's own tone, measured quietly so the limiter stays out of it, and the tone ready() gives a Lyria record
  const TONES = [100, 1000, 4000, 8000, 10000, 12000, 14000, 16000], tone = (y, n0, a) => TONES.map(f => { let re = 0, im = 0; const w = 2 * Math.PI * f / SR; for (let n = 0; n < 32768; n++) { re += y[n0 + n] * Math.cos(w * n); im -= y[n0 + n] * Math.sin(w * n); } return [f, db(Math.hypot(re, im) / a)]; });
  {
    const ctx = new OfflineAudioContext(2, SR + 32768, SR), m = await S.createMaster(ctx), imp = new AudioBuffer({ length: 1, sampleRate: SR, numberOfChannels: 2 }), src = new AudioBufferSourceNode(ctx, { buffer: imp });
    imp.getChannelData(0)[0] = imp.getChannelData(1)[0] = 0.1; src.connect(m.input); src.start(1);
    out.master = tone((await ctx.startRendering()).getChannelData(0), SR, 0.1);
    const x = new Float32Array(32768); x[16384] = 1; S.ready(x, SR, S.AIR_DB); out.air = tone(x, 0, 1);
  }
  // --- clicks: 55 Hz + 1 kHz sines through a channel while every control moves (kills, boost, filter sweeps across the
  //     centre, echo with a tempo change, fader cut); clicks are broadband, so watch what comes out above 8 kHz
  {
    const ctx = new OfflineAudioContext(2, SR * 7, SR), bus = new GainNode(ctx), m = new ChannelMergerNode(ctx, { numberOfInputs: 2 }), ch = S.createChannel(ctx, bus);
    bus.connect(m, 0, 0); [1, 2, 3, 4].map(() => new BiquadFilterNode(ctx, { type: 'highpass', frequency: 8000, Q: -3.0103 })).reduce((p, f) => p.connect(f), bus).connect(m, 0, 1); m.connect(ctx.destination);
    for (const [f, a] of [[55, 0.3], [1000, 0.2]]) { const o = new OscillatorNode(ctx, { frequency: f }); o.connect(new GainNode(ctx, { gain: a })).connect(ch.input); o.start(0); }
    ch.fader.value = 1; ch.eq(0, -26, 0.5); ch.eq(0, 0, 1.0); ch.eq(1, -26, 1.5); ch.eq(1, 6, 2.0); ch.eq(1, 0, 2.3);
    ch.filter(-1, 2.5, 1); ch.filter(0, 3.7, 0.3); ch.filter(1, 4.2, 1); ch.filter(0, 5.4, 0.05); ch.filter(-0.3, 5.6, 0.05); ch.filter(0.3, 5.8, 0.1); ch.filter(0, 6.0, 0.05);
    ch.echo(0.6, 5.0, 0.48); ch.echo(0.6, 5.5, 0.44); ch.fader.setValueAtTime(1, 6.3); ch.fader.linearRampToValueAtTime(0, 6.32);
    const r = await ctx.startRendering(), x = r.getChannelData(1), w = 240; let worst = -Infinity, at = 0;
    for (let k = SR * 0.3; k + w < x.length; k += w) { let e = 0; for (let i = k; i < k + w; i++) e += x[i] * x[i]; const v = dbE(e / w + 1e-30); if (v > worst) { worst = v; at = k / SR; } }
    out.clicks = { worst, at };
  }
  // --- independent meters: BS.1770 K-weighting at 48 kHz, energies per 100 ms; true peak by 4x windowed-sinc oversampling
  const kEnergy = chs => {
    const n = Math.floor(chs[0].length / 4800), e = new Float64Array(n);
    for (const x of chs) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
      for (let k = 0, i = 0; k < n; k++) for (const end = i + 4800; i < end; i++) {
        const y = 1.53512485958697 * x[i] - 2.69169618940638 * x1 + 1.19839281085285 * x2 + 1.69065929318241 * y1 - 0.73248077421585 * y2;
        const z = y - 2 * y1 + y2 + 1.99004745483398 * z1 - 0.99007225036621 * z2; x2 = x1; x1 = x[i]; y2 = y1; y1 = y; z2 = z1; z1 = z; e[k] += z * z / 4800;
      }
    }
    return e;
  };
  const shortTerm = e => Array.from({ length: Math.max(0, e.length - 29) }, (_, k) => { let m = 0; for (let j = k; j < k + 30; j++) m += e[j]; return -0.691 + dbE(m / 30); });
  const integrated = e => {                                                 // BS.1770-4: 400 ms blocks, 75% overlap, -70 absolute and -10 relative gates
    const z = []; for (let k = 0; k + 4 <= e.length; k++) z.push((e[k] + e[k + 1] + e[k + 2] + e[k + 3]) / 4);
    const L = v => -0.691 + dbE(v), mean = a => a.reduce((p, q) => p + q, 0) / a.length, abs = z.filter(v => L(v) > -70), rel = L(mean(abs)) - 10;
    return L(mean(abs.filter(v => L(v) > rel)));
  };
  const TP = 32, sinc = [0.25, 0.5, 0.75].map(f => Array.from({ length: TP }, (_, j) => { const u = f - (j - TP / 2 + 1); return Math.sin(Math.PI * u) / (Math.PI * u) * (0.42 + 0.5 * Math.cos(Math.PI * u / (TP / 2)) + 0.08 * Math.cos(2 * Math.PI * u / (TP / 2))); }));
  const truePeak = chs => {
    let p = 0; for (const x of chs) for (const v of x) { const a = Math.abs(v); if (a > p) p = a; } const high = 0.7 * p;
    for (const x of chs) for (let m = TP / 2; m < x.length - TP / 2; m++) {
      if (Math.abs(x[m]) < high && Math.abs(x[m + 1]) < high) continue;     // intersample overs only happen next to big samples
      for (const h of sinc) { let y = 0; for (let j = 0; j < TP; j++) y += x[m - TP / 2 + 1 + j] * h[j]; if (Math.abs(y) > p) p = Math.abs(y); }
    }
    return db(p);
  };

  // --- resampling: Chrome's source node (linear interpolation) vs createPlayer (windowed sinc) at the rates the engine rides
  const N = 32768, fft = (re, im) => {
    const n = re.length; for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) { const h = len >> 1, a = -2 * Math.PI / len; for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) { const cr = Math.cos(a * k), ci = Math.sin(a * k), p = i + k, q = p + h, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; } }
  };
  const bh = Float64Array.from({ length: N }, (_, i) => 0.35875 - 0.48829 * Math.cos(2 * Math.PI * i / N) + 0.14128 * Math.cos(4 * Math.PI * i / N) - 0.01168 * Math.cos(6 * Math.PI * i / N));
  const through = async (kind, buf, rate, offset, len) => {
    const ctx = new OfflineAudioContext(buf.numberOfChannels, len, SR); await S.createMaster(ctx);
    const s = kind === 'player' ? S.createPlayer(ctx, buf) : new AudioBufferSourceNode(ctx, { buffer: buf });
    s.playbackRate.value = rate; s.connect(ctx.destination); s.start(0, offset);
    const r = await ctx.startRendering(); return [...Array(r.numberOfChannels)].map((_, c) => r.getChannelData(c));
  };
  const RATES = [1, 1.013, 1.04, 0.96], KINDS = ['source node', 'player'];
  out.resample = {};
  for (const kind of KINDS) for (const rate of RATES) {
    const r = out.resample[`${kind} ${rate}`] = { spur: -Infinity, loss: 0 };
    for (const f of [1000, 5000, 10000, 15000, 18000]) {
      const sine = new AudioBuffer({ length: SR * 2, sampleRate: SR }), d = sine.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * f * i / SR);
      const y = (await through(kind, sine, rate, 0.25 + 0.37 / SR, N + 2400))[0].subarray(2400), w = 2 * Math.PI * f * rate / SR, R = new Float64Array(N), I = new Float64Array(N);
      let re = 0, im = 0, bsum = 0; for (let n = 0; n < N; n++) { re += y[n] * bh[n] * Math.cos(w * n); im -= y[n] * bh[n] * Math.sin(w * n); bsum += bh[n]; R[n] = y[n] * bh[n]; }
      fft(R, I); const amp = Math.hypot(re, im), k0 = f * rate * N / SR; let worst = 0; for (let k = 4; k < N / 2; k++) if (Math.abs(k - k0) > 12) worst = Math.max(worst, Math.hypot(R[k], I[k]));
      const level = db(2 * amp / bsum / 0.5), spur = db(worst / amp);
      if (f <= 16000) { r.spur = Math.max(r.spur, spur); r.loss = Math.min(r.loss, level); } else Object.assign(r, { spur18: spur, level18: level });
    }
  }
  // the hi-hat-heaviest 4 s of a lossless record against a 256-tap reference resampler: error and level by band
  const rec = await decode(hq), L0 = rec.getChannelData(0); let hat = 30, hatE = 0;
  for (let t = 30; t + 4 < rec.duration - 10; t++) { let e = 0; for (let i = t * SR; i < (t + 4) * SR; i += 2) e += (L0[i + 1] - L0[i]) ** 2; if (e > hatE) { hatE = e; hat = t; } }
  const RT = 256, RP = 4096, i0 = x => { let s = 1, t = 1; for (let k = 1; k < 40; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; }, RK = new Float64Array((RP + 1) * RT);
  for (let p = 0; p <= RP; p++) for (let j = 0; j < RT; j++) { const u = j - (RT / 2 - 1) - p / RP, q = u / (RT / 2); RK[p * RT + j] = (u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * (Math.abs(q) < 1 ? i0(14 * Math.sqrt(1 - q * q)) / i0(14) : 0); }
  const reference = (rate, len) => [0, 1].map(c => { const x = rec.getChannelData(c), y = new Float32Array(len), r32 = Math.fround(rate); for (let n = 0; n < len; n++) { const pos = hat * SR + n * r32, i = Math.floor(pos), ph = (pos - i) * RP, p0 = ph | 0, t = ph - p0, b = i - RT / 2 + 1; let v = 0; for (let j = 0; j < RT; j++) { const k = RK[p0 * RT + j]; v += (k + t * (RK[(p0 + 1) * RT + j] - k)) * x[b + j]; } y[n] = v; } return y; });
  const BANDS = [[20, 4000], [4000, 8000], [8000, 12000], [12000, 16000], [16000, 20000]], M = 8192;
  const bands = chs => { const e = BANDS.map(() => 0); for (const x of chs) for (let k = 0; k + M <= x.length; k += M / 2) { const R = new Float64Array(M), I = new Float64Array(M); for (let n = 0; n < M; n++) R[n] = x[k + n] * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / M)); fft(R, I); BANDS.forEach(([a, b], i) => { for (let q = Math.ceil(a * M / SR); q < b * M / SR; q++) e[i] += R[q] ** 2 + I[q] ** 2; }); } return e; };
  out.hats = { at: hat, rows: [] };
  for (const rate of [1.013, 1.04]) {
    const len = SR * 4, ref = reference(rate, len), eRef = bands(ref);
    for (const kind of KINDS) {
      const y = (await through(kind, rec, rate, hat, len)).map(x => x.subarray(0, len)), err = bands(y.map((x, c) => x.map((v, n) => v - ref[c][n]))), eY = bands(y);
      out.hats.rows.push({ kind, rate, esr: err.map((v, i) => dbE(v / eRef[i])), level: eY.map((v, i) => dbE(v / eRef[i])) });
    }
  }
  // CPU: 30 s of two decks (rates 1.013 and 0.97) through channels and master, rendered as fast as the machine can
  out.cpu = {};
  for (const kind of KINDS) {
    const ctx = new OfflineAudioContext(2, SR * 30, SR), m = await S.createMaster(ctx);
    for (const rate of [1.013, 0.97]) { const ch = S.createChannel(ctx, m.input), s = kind === 'player' ? S.createPlayer(ctx, rec) : new AudioBufferSourceNode(ctx, { buffer: rec }); s.playbackRate.value = rate; s.connect(ch.input); ch.fader.value = 0.7; s.start(0, 40); }
    const t = performance.now(); await ctx.startRendering(); out.cpu[kind] = 30000 / (performance.now() - t);
  }

  // --- beat grid: tempo near the asked BPM and phase, from a comb over low-end onsets
  const grid = (buf, bpm) => {
    const x = buf.getChannelData(0), y = buf.getChannelData(1), hop = 128, n = Math.floor(x.length / hop), env = new Float32Array(n); let lp = 0, prev = 0;
    for (let k = 0; k < n; k++) { let s = 0; for (let i = k * hop; i < (k + 1) * hop; i++) { lp += 0.01 * ((x[i] + y[i]) - lp); s += lp * lp; } env[k] = Math.max(0, s - prev); prev = s; }
    let best = { score: -1 };
    for (let b = bpm - 1; b <= bpm + 1; b += 0.01) {
      const per = 60 / b * SR / hop;
      for (let ph = 0; ph < per; ph += 1) { let sc = 0; for (let t = ph; t < n; t += per) sc += env[Math.round(t)] || 0; if (sc > best.score) best = { score: sc, bpm: b, phase: ph * hop / SR }; }
    }
    return best;
  };

  // --- render A and B on two channels into the master, with the 4-channel trick to also capture the pre-limiter sum
  const render = async (A, B, secs, plan) => {
    const ctx = new OfflineAudioContext(4, Math.round(SR * secs), SR), m = await S.createMaster(ctx), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(4);
    m.input.connect(split); split.connect(merge, 0, 2); split.connect(merge, 1, 3); merge.connect(ctx.destination);
    const decks = [A, B].map(d => { const ch = S.createChannel(ctx, m.input), src = S.createPlayer(ctx, d.buf); src.connect(ch.input); ch.trim.value = d.trim; return { ch, src }; });
    plan(decks, ctx); const r = await ctx.startRendering();
    return { post: [r.getChannelData(0), r.getChannelData(1)], pre: [r.getChannelData(2), r.getChannelData(3)] };
  };
  const limiterStats = ({ pre, post }) => {                                 // gain reduction = pre/post level over 10 ms frames, after finding the limiter's delay
    let lag = 0, best = -Infinity; for (let l = 0; l < 1024; l++) { let c = 0; for (let i = SR * 5; i < SR * 6; i++) c += pre[0][i] * post[0][i + l]; if (c > best) { best = c; lag = l; } }
    const f = 480, gr = []; for (let k = 0; k + f + lag <= pre[0].length; k += f) { let a = 0, b = 0; for (let i = k; i < k + f; i++) { a += pre[0][i] ** 2 + pre[1][i] ** 2; b += post[0][i + lag] ** 2 + post[1][i + lag] ** 2; } if (a > 1e-4) gr.push(dbE(a / Math.max(b, 1e-12))); }
    gr.sort((p, q) => p - q); return { median: gr[gr.length >> 1], p99: gr[Math.floor(gr.length * 0.99)], max: gr.at(-1), over1dB: gr.filter(v => v > 1).length / gr.length };
  };

  // --- loudness trims over the whole crate
  out.crate = [];
  for (const t of crate) {
    const buf = await decode(t.url), trim = S.loudnessTrim(buf), chs = [0, 1].map(c => buf.getChannelData(c)), e = kEnergy(chs), st = shortTerm(e).sort((p, q) => p - q);
    const after = v => v + db(trim), loudHalf = -0.691 + dbE(st.slice(st.length >> 1).reduce((p, v) => p + 10 ** ((v + 0.691) / 10), 0) / (st.length - (st.length >> 1)));
    out.crate.push({ id: t.id, url: t.url, raw: integrated(e), trimDb: db(trim), integrated: after(integrated(e)), loudHalf: after(loudHalf), p90: after(st[Math.floor(st.length * 0.9)]), tp: truePeak(chs) });
  }

  // --- a record at rest leaves the strip as it went in, at both output rates: 20 s of the one with the highest peaks after its trim (an MP3's
  //     overs come clipped when it is decoded at its own rate: the cap must hold there too) and of the loudest master
  out.rest = [];
  for (const t of [(k => out.crate.reduce((p, q) => k(q) > k(p) ? q : p))(t => t.trimDb + t.tp), out.crate.reduce((p, q) => q.trimDb < p.trimDb ? q : p)]) for (const sr of [44100, 48000]) {
    const buf = await new OfflineAudioContext(2, 1, sr).decodeAudioData(await (await fetch(t.url)).arrayBuffer()), cap = db(S.loudnessTrim(buf)) + truePeak([0, 1].map(c => buf.getChannelData(c)));
    const raw = [0, 1].map(c => buf.getChannelData(c).slice(sr * 120, sr * 140)), ctx = new OfflineAudioContext(2, sr * 20, sr); await S.createMaster(ctx); for (const c of [0, 1]) S.ready(buf.getChannelData(c), sr);
    const ch = S.createChannel(ctx, ctx.destination), src = S.createPlayer(ctx, buf); src.connect(ch.input); ch.fader.value = 1; src.start(0, 120); const r = await ctx.startRendering(), y = [0, 1].map(c => r.getChannelData(c));
    let d = 0, e = 0; raw.forEach((x, c) => { for (let i = sr; i < x.length; i++) { d += (y[c][i] - x[i]) ** 2; e += x[i] ** 2; } }); out.rest.push({ id: t.id, sr, off: dbE(d / e), grown: truePeak(y.map(x => x.subarray(sr))) - truePeak(raw.map(x => x.subarray(sr))), cap });
  }

  // --- ending a set: a fade without a tick, also while a jump back is scheduled and the old player still runs up to it
  const E = await import('/dj-engine.js'); out.stop = [];
  for (const jump of [false, true]) {
    const t = crate.find(t => t.id === 'concrete') || crate[0], ctx = new OfflineAudioContext(2, SR * 180, SR), eng = await E.createDecks(ctx, { load: t => decode(t.url) }), D = eng._decks[0];
    await eng.start({ ...t, point: E.GENRES[t.genre] }); let q = 25; eng.run(24);
    if (jump) { for (let h = 24; h < 178 && !D.start; h += 0.5) { if (!eng.wanted) eng.request('extend'); eng.run(h); } while (eng.beat(q).pos < D.start) q += 0.01; q -= 0.5; }
    ctx.suspend(q).then(() => { eng.stop(); ctx.resume(); }); const x = (await ctx.startRendering()).getChannelData(0), i0 = Math.round(q * SR), step = (a, b) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i + 1] - x[i])); return m; }, peak = (a, b) => db(x.subarray(i0 + a * SR, i0 + b * SR).reduce((m, v) => Math.max(m, Math.abs(v)), 1e-7));
    out.stop.push({ jump: !!D.start, tick: step(i0 - 400, i0 + SR / 50), music: step(i0 - SR, i0 - 400), before: peak(-1, 0), after: peak(0.35, 1.5) });
  }

  // --- the 32-bar blend: A alone 4 bars, B fades in over bars 0-8 (low killed, mids -10), bass swap on bar 16,
  //     mids trade over bars 16-24, A fades out over bars 24-32, B alone 4 bars
  //     Each record plays its steadiest 36 bars (on a 4-bar line, no breakdown), so what moves is the mixer, not the arrangement.
  const [ta, tb] = [crate.find(t => t.id === 'night-shift') || crate[0], crate.find(t => t.id === 'glass-rivers') || crate[1]];
  const load = async t => {
    const buf = await decode(t.url), g = grid(buf, t.bpm), bar = 240 / g.bpm, st = shortTerm(kEnergy([0, 1].map(c => buf.getChannelData(c)))), med = [...st].sort((p, q) => p - q)[st.length >> 1];
    let best = { r: Infinity, s: g.phase };
    for (let s = g.phase; s + 36 * bar + 1 < buf.duration; s += 4 * bar) { const w = st.slice(Math.round((s + 3) * 10) - 30, Math.round((s + 36 * bar) * 10) - 30), lo = Math.min(...w), r = Math.max(...w) - lo; if (lo > med - 3 && r < best.r) best = { r, s }; }
    const trim = S.loudnessTrim(buf); for (let c = 0; c < buf.numberOfChannels; c++) S.ready(buf.getChannelData(c), SR, t.title ? S.AIR_DB : 0);   // as the engine loads it
    return { buf, g, trim, start: best.s };
  };
  const A = await load(ta), B = await load(tb), beat = 60 / A.g.bpm, bar = 4 * beat, t0 = 0.05, tm = t0 + 4 * bar, secs = t0 + 40 * bar + 0.5;
  out.blend = { A: ta.id, B: tb.id, bpmA: A.g.bpm, bpmB: B.g.bpm, startA: A.start, startB: B.start };
  const mix = await render(A, B, secs, ([a, b]) => {
    a.src.start(t0, A.start); a.ch.fader.setValueAtTime(1, 0);
    b.src.playbackRate.value = A.g.bpm / B.g.bpm; b.src.start(tm, B.start); b.ch.eq(0, -26, 0, 0.003); b.ch.eq(1, -10, 0, 0.003);
    b.ch.fader.setValueAtTime(0, tm); b.ch.fader.linearRampToValueAtTime(1, tm + 8 * bar);
    a.ch.eq(0, -26, tm + 16 * bar, 0.03); b.ch.eq(0, 0, tm + 16 * bar, 0.03);
    a.ch.eq(1, -10, tm + 16 * bar, 8 * bar); b.ch.eq(1, 0, tm + 16 * bar, 8 * bar);
    a.ch.fader.setValueAtTime(1, tm + 24 * bar); a.ch.fader.linearRampToValueAtTime(0, tm + 32 * bar);
  });
  const st = shortTerm(kEnergy(mix.post)), stAt = t => st[Math.round(t * 10) - 30], span = (a, b) => st.slice(Math.round(a * 10) - 30, Math.round(b * 10) - 30);  // value at t covers t-3..t
  const mean = a => a.reduce((p, q) => p + q, 0) / a.length, pre = mean(span(t0 + 3, tm)), post = mean(span(tm + 32 * bar + 3, secs - 0.5));
  let dev = 0, devAt = 0; for (let t = tm; t <= tm + 32 * bar + 3; t += 0.1) { const k = Math.min(1, Math.max(0, (t - tm) / (32 * bar))), d = stAt(t) - (pre + (post - pre) * k); if (Math.abs(d) > Math.abs(dev)) { dev = d; devAt = (t - tm) / bar; } }
  out.blend = { ...out.blend, pre, post, dev, devAtBar: devAt, range: Math.max(...span(t0 + 3, secs - 0.5)) - Math.min(...span(t0 + 3, secs - 0.5)), tp: truePeak(mix.post), gr: limiterStats(mix) };
  out.blend.byBar = Array.from({ length: 19 }, (_, i) => stAt(tm + (i * 2) * bar));
  const pcm16 = ([L, R]) => { const pcm = new Int16Array(L.length * 2); for (let i = 0; i < L.length; i++) { pcm[2 * i] = L[i] * 32767; pcm[2 * i + 1] = R[i] * 32767; } let s = ''; const u8 = new Uint8Array(pcm.buffer); for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  out.wav = wantWav ? { blend: pcm16(mix.post) } : {};

  // --- stress: both decks full, no EQ cuts, trims +6 dB too hot: the limiter must still hold the ceiling
  const hot = await render({ ...A, trim: A.trim * 2 }, { ...B, trim: B.trim * 2 }, 20, ([a, b]) => { a.src.start(0, A.start); b.src.start(0, B.start); b.src.playbackRate.value = A.g.bpm / B.g.bpm; a.ch.fader.value = b.ch.fader.value = 1; });
  out.hot = { tp: truePeak(hot.post), gr: limiterStats(hot) };

  // --- echo out: one bar into a 3/4-beat echo, fader cut on the downbeat; the tail must thin out and die
  const echo = await render(A, B, 12, ([a]) => { a.src.start(0, A.start); a.ch.fader.setValueAtTime(1, 0); a.ch.echo(0.8, 0, beat, 0.01); a.ch.fader.setValueAtTime(1, bar); a.ch.fader.linearRampToValueAtTime(0, bar + 0.01); });
  const ee = kEnergy(echo.post), lv = s => dbE(ee.slice(s * 10, s * 10 + 5).reduce((p, q) => p + q, 0) / 5 + 1e-15);
  if (wantWav) out.wav.echo = pcm16(echo.post);
  out.echo = { bar: lv(Math.floor(bar) - 1), after1s: lv(Math.ceil(bar) + 1), after3s: lv(Math.ceil(bar) + 3), after6s: lv(Math.ceil(bar) + 6), tp: truePeak(echo.post) };
  return out;
}, { crate, hq, wantWav: !!wavDir });
await browser.close(); server.close();

// CPU of the two worklets: their processors run in Node (same V8 engine) on 10 s of noise, hot enough that the limiter works
// all the time. (Chrome's offline render thread runs at low priority and its speed swings 3-4x between runs.)
const procs = {}, { pathToFileURL } = await import('node:url');
Object.assign(globalThis, { sampleRate: 48000, currentFrame: 0, AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {} }; } }, registerProcessor: (n, c) => { procs[n] = c; } });
for (const f of ['dj-player-worklet.js', 'dj-limiter-worklet.js']) await import(pathToFileURL(path.join(root, 'public', f)).href);
const noise = [0, 1].map(() => Float32Array.from({ length: 48000 * 11 }, () => 2 * Math.random() - 1)), cpu = {};
for (const [name, opts, params] of [['dj-player', { processorOptions: { data: noise, rate: 48000 } }, { playbackRate: [1.013], start: [0], startFine: [0], offset: [0.5], offsetFine: [0], stop: [-1], stopFine: [0] }], ['dj-limiter', {}, {}]]) {
  const p = new procs[name](opts), outs = [[new Float32Array(128), new Float32Array(128)]], t = performance.now();
  for (let f = 0; f < 48000 * 10; f += 128) { globalThis.currentFrame = f; p.process([noise.map(x => x.subarray(f, f + 128))], outs, params); }
  cpu[name] = (performance.now() - t) / 100;                                // ms per 10 s of audio / 100 = % of one core
}

// --- report
const f = (v, d = 1) => (v >= 0 ? ' ' : '') + v.toFixed(d), checks = [];
const check = (name, ok, value) => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(46)} ${value}`); };
console.log('\nDJ sound check\n');
check('EQ flat at 0 dB, 30 Hz-16 kHz (max |dB|)', res.eqFlat <= 0.5, f(res.eqFlat, 3) + ' dB');
for (const [k, v] of Object.entries(res.kills)) k === 'low80' ? console.log(`      kill low at 80 Hz (near the 220 Hz crossover) ${f(v)} dB`) : check(`kill ${k}`, v <= -40, f(v) + ' dB');
console.log(`      boosts +6: ${Object.entries(res.boost).map(([k, v]) => `${k} ${f(v)}`).join(', ')} dB`);
check('filter back at centre = flat (max diff)', res.filterCentre <= 0.1, f(res.filterCentre, 3) + ' dB');
console.log(`      filter: ${Object.entries(res.filterSweep).map(([k, v]) => `${k} ${f(v)}`).join(', ')} dB`);
const B = res.blend;
check(`blend ${B.A} -> ${B.B}: short-term vs line (max)`, Math.abs(B.dev) <= 1.5, `${f(B.dev)} dB at bar ${B.devAtBar.toFixed(1)}  (A ${f(B.pre)} -> B ${f(B.post)} LUFS, range ${f(B.range)})`);
console.log(`      from ${B.startA.toFixed(1)} s / ${B.startB.toFixed(1)} s, bpm ${B.bpmA.toFixed(2)} / ${B.bpmB.toFixed(2)};  short-term every 2 bars from bar 0: ${B.byBar.map(v => v?.toFixed(1)).join(' ')}`);
check('blend true peak', B.tp <= -0.5, f(B.tp, 2) + ' dBTP');
console.log(`      limiter gain reduction in blend: median ${f(B.gr.median, 2)}, p99 ${f(B.gr.p99, 2)}, max ${f(B.gr.max, 2)} dB, >1 dB ${(B.gr.over1dB * 100).toFixed(1)}% of time`);
check('hot stress (+6 dB, both decks full) true peak', res.hot.tp <= -0.5, `${f(res.hot.tp, 2)} dBTP  (GR median ${f(res.hot.gr.median, 1)}, max ${f(res.hot.gr.max, 1)} dB)`);
check('no clicks: HF burst while every control moves', res.clicks.worst < -70, `${f(res.clicks.worst)} dBFS above 8 kHz (worst 5 ms, at ${res.clicks.at.toFixed(2)} s)`);
check('echo tail dies (6 s after cut vs playing)', res.echo.after6s - res.echo.bar < -40 && res.echo.tp <= -0.5, `playing ${f(res.echo.bar)}, +1 s ${f(res.echo.after1s)}, +3 s ${f(res.echo.after3s)}, +6 s ${f(res.echo.after6s)} dB`);
console.log(`\n      resampling        rate    worst image/alias <=16 kHz   level <=16 kHz   at 18 kHz (image, level)`);
for (const [k, r] of Object.entries(res.resample)) console.log(`      ${k.padEnd(24)} ${f(r.spur).padStart(8)} dB ${f(r.loss, 2).padStart(16)} dB    ${f(r.spur18)} dB, ${f(r.level18, 2)} dB`);
const pl = Object.entries(res.resample).filter(([k]) => k.startsWith('player')).map(([, r]) => r);
check('player: images under -70 dB, loss under 0.5 dB to 16 kHz', pl.every(r => r.spur <= -70 && r.loss >= -0.5), `worst ${f(Math.max(...pl.map(r => r.spur)))} dB, ${f(Math.min(...pl.map(r => r.loss)), 2)} dB`);
console.log(`      hats (concrete at ${res.hats.at} s) vs a 256-tap reference: error / level by band ${['<4k', '4-8k', '8-12k', '12-16k', '16-20k'].join(' ')}`);
for (const r of res.hats.rows) console.log(`      ${(r.kind + ' ' + r.rate).padEnd(20)} error ${r.esr.map(v => f(v, 0).padStart(4)).join(' ')} dB   level ${r.level.map(v => f(v, 2)).join(' ')} dB`);
const ph = res.hats.rows.filter(r => r.kind === 'player');
check('player matches the reference on hats (error < -60 dB to 16 kHz)', ph.every(r => r.esr.slice(0, 4).every(v => v < -60)), `worst ${f(Math.max(...ph.flatMap(r => r.esr.slice(0, 4))))} dB`);
const load = 2 * cpu['dj-player'] + cpu['dj-limiter'];
check('CPU: 2 players + limiter under 5% of a core', load < 5, `${load.toFixed(1)}% (player ${cpu['dj-player'].toFixed(2)}% a deck, limiter ${cpu['dj-limiter'].toFixed(2)}%)`);
console.log(`      whole chain (2 decks, channels, master) rendered offline: player ${res.cpu.player.toFixed(1)}x, source node ${res.cpu['source node'].toFixed(1)}x real time (Chrome's offline thread)`);
check('master flat, 100 Hz-16 kHz (max |dB|)', res.master.every(([, v]) => Math.abs(v) < 0.1), f(Math.max(...res.master.map(([, v]) => Math.abs(v))), 3) + ' dB');
check('air for Lyria records: only above 4 kHz, +2 dB on top', res.air.every(([fr, v]) => fr > 4000 || Math.abs(v) < 0.1) && Math.abs(res.air.at(-1)[1] - 1.8) < 0.2, res.air.map(([fr, v]) => `${fr >= 1000 ? fr / 1000 + 'k' : fr} ${f(v, 2)}`).join(', ') + ' dB');
for (const r of res.rest) check(`at rest, ${r.id.slice(0, 24)} ${r.sr / 1000}k: as it came`, r.off < -20 && r.grown < 1 && r.cap < 2.2, `difference ${f(r.off)} dB, true peak ${r.grown < 0 ? '' : '+'}${r.grown.toFixed(2)} dB; after trim ${f(r.cap, 2)} dBTP`);
for (const [page, { isolated, ...ways }] of Object.entries(loaded)) for (const [way, r] of Object.entries(ways)) check(`load (${page}): ${way}`, isolated === (page === 'isolated') && r.off < -100 && r.same && r.loads === r.want, `${f(r.off, 0)} dB off readied once, ${r.same ? 'same' : 'OTHER'} analysis and trim, decoded ${r.loads}x`);
for (const r of res.stop) check(`stop${r.jump ? ' before a scheduled jump' : ''}: no tick, then silence`, r.tick <= 1.5 * r.music && r.after < -60 && r.before > -30, `step ${r.tick.toFixed(3)} (the music's own ${r.music.toFixed(3)}), ${f(r.before, 0)} dB, after 0.35 s ${f(r.after, 0)} dB`);
const capped = t => t.trimDb + t.tp > 1.8, even = res.crate.filter(t => !capped(t)), spread = k => { const v = even.map(t => t[k]), m = v.reduce((p, q) => p + q) / v.length; return Math.max(...v.map(x => Math.abs(x - m))); };
console.log(`\n      ${'track'.padEnd(18)} raw LUFS  trim dB  → integrated  loud half  p90 short  raw TP`);
for (const t of res.crate) console.log(`      ${t.id.padEnd(18)} ${f(t.raw).padStart(8)} ${f(t.trimDb).padStart(8)}  ${f(t.integrated).padStart(11)} ${f(t.loudHalf).padStart(10)} ${f(t.p90).padStart(10)} ${f(t.tp, 2).padStart(7)}`);
check(`trims: no true peak lifted over +2 dBTP`, res.crate.every(t => t.trimDb + t.tp < 2.2), `highest ${f(Math.max(...res.crate.map(t => t.trimDb + t.tp)), 2)} dBTP; held back by it (quieter than the rest): ${res.crate.filter(capped).map(t => `${t.id} ${f(t.loudHalf)} LUFS`).join(', ') || 'none'}`);
check(`trims: the other ${even.length} tracks' loud half within ±1 LU`, spread('loudHalf') <= 1, `±${spread('loudHalf').toFixed(2)} LU (integrated ±${spread('integrated').toFixed(2)}, p90 ±${spread('p90').toFixed(2)})`);
for (const [name, b64] of wavDir ? Object.entries(res.wav) : []) {
  fs.mkdirSync(wavDir, { recursive: true }); const d = Buffer.from(b64, 'base64'), h = Buffer.alloc(44), file = path.join(wavDir, name + '.wav');
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d])); console.log('wrote', file);
}
process.exit(checks.every(Boolean) ? 0 : 1);
