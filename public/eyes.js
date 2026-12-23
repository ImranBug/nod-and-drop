// Face measurements. Pure functions (no DOM), shared by the page, faces-worker.js and the tests. Everything goes by the time stamps, never by the
// number of samples, so the page may look 10 to 30 times a second.
// Thresholds are hand-set starting points, not validated psychology.
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const med = a => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;

// One FaceLandmarker result -> one sample, in video pixels (null when there is no face).
export function extract(res, t, w, h) {
  const lm = res.faceLandmarks?.[0], bs = res.faceBlendshapes?.[0]?.categories, m = res.facialTransformationMatrixes?.[0]?.data;
  if (!lm || !bs || !m) return null;
  const b = Object.fromEntries(bs.map(c => [c.categoryName, c.score])), two = k => (b[k + 'Left'] + b[k + 'Right']) / 2, P = i => [lm[i].x * w, lm[i].y * h];
  const d = (i, j) => Math.hypot(P(i)[0] - P(j)[0], P(i)[1] - P(j)[1]), deg = 180 / Math.PI;
  const openR = d(159, 145) / d(469, 471), openL = d(386, 374) / d(474, 476);                    // lid gap in iris widths: distance cancels out
  return {
    t, smile: two('mouthSmile'), grin: grin(lm, m, w, h), blink: two('eyeBlink'),
    jaw: b.jawOpen, frown: two('browDown'), open: (openR + openL) / 2,
    gazeOff: Math.max(two('eyeLookOut'), two('eyeLookIn'), two('eyeLookUp')),
    pitch: Math.atan2(m[6], m[10]) * deg, yaw: Math.atan2(-m[2], Math.hypot(m[6], m[10])) * deg, roll: Math.atan2(m[1], m[0]) * deg, dist: -m[14], tx: m[12], ty: m[13],   // tx, ty: head position in cm (a bounce moves it)
    // Finer detail for the DJ brain. gazeX: + = looking to their right; gazeY: + = looking up.
    openR, openL, wide: two('eyeWide'), squint: two('eyeSquint'),
    gazeX: ((b.eyeLookOutRight + b.eyeLookInLeft) - (b.eyeLookOutLeft + b.eyeLookInRight)) / 2, gazeY: two('eyeLookUp') - two('eyeLookDown'),
    browUp: b.browInnerUp, browOut: two('browOuterUp'), cheek: two('cheekSquint'), pucker: b.mouthPucker, press: two('mouthPress'), mouthFrown: two('mouthFrown'), sneer: two('noseSneer'),
  };
}

// The smile from the mouth's shape: corners up towards the eyes and apart, in eye distances, 1 = about a full smile more than 0. MediaPipe's
// own mouthSmile has a dead zone: on a drawn face a quarter of a smile reads 0.007 and 40% reads 0.16, so a small smile never showed.
// Measured in the head's own frame (its pose turned back out). Outer eye corners and mouth corners lie about equally deep, so a nod
// hardly moves it. Only the change from this person's resting face means anything: see smileOf().
function grin(lm, m, w, h) {
  const v = (i, j) => { const d = [(lm[i].x - lm[j].x) * w, (lm[j].y - lm[i].y) * h, (lm[j].z - lm[i].z) * w]; return [0, 4, 8].map(c => m[c] * d[0] + m[c + 1] * d[1] + m[c + 2] * d[2]); };
  const size = Math.hypot(...v(263, 33)), drop = (v(33, 61)[1] + v(263, 291)[1]) / 2;
  return (Math.abs(v(291, 61)[0]) / 0.2 - drop / 0.1) / 2 / size;
}
// How much more this face smiles than at rest, 0..1: the mouth's shape or MediaPipe's score, whichever shows more. Turned away: unknown, 0.
export const smileOf = (x, b) => Math.max(0, Math.min(1, Math.max(x.smile - b.smile, Number.isFinite(x.grin) && Number.isFinite(b.grin) && Math.abs(x.yaw - b.yaw) < 20 ? x.grin - b.grin : 0)));
export const SMALL_SMILE = 0.12;
// The resting mouth drifts (posture, distance) and may have been smiling at the start: follow it, down at once and up over a few minutes.
export function settle(b, samples) { const g = med(samples.map(x => x.grin).filter(Number.isFinite)); if (Number.isFinite(g)) b.grin = Number.isFinite(b.grin) && g > b.grin ? b.grin + 0.1 * (g - b.grin) : g; }

// Seconds the face was really in view; a gap counts for at most 0.2 s.
const seenFor = samples => samples.reduce((s, x, i) => (i ? s + Math.min(x.t - samples[i - 1].t, 0.2) : 0), 0);
// This person's resting face, from about their first 8 s in view; null before that.
export const baseline = samples => { if (seenFor(samples) < 7.5) return null; const open = med(samples.map(s => s.open)), good = samples.filter(s => s.open > 0.6 * open), m = k => med(samples.map(s => s[k]).filter(Number.isFinite)); return { open, smile: m('smile'), grin: m('grin'), jaw: m('jaw'), frown: m('frown'), yaw: m('yaw'), dist: m('dist'), gazeOff: med(good.map(s => s.gazeOff)),
  ...Object.fromEntries(['openR', 'openL', 'wide', 'squint', 'gazeY', 'browUp', 'browOut', 'cheek', 'pucker', 'press', 'mouthFrown', 'sneer'].map(k => [k, m(k)])) }; };
const shut = (s, b) => s.blink > 0.5 || s.open < 0.6 * b.open;
// Each run of shut eyes -> its length in seconds. A run ends at the last look before the face went out of view, and at the last one of all.
function shutRuns(samples, b) {
  const out = []; let start = null, last = null;
  for (const x of [...samples, null]) {
    const gone = last && (!x || x.t - last.t > 0.5), closed = x && shut(x, b);
    if (start !== null && (gone || !closed)) { out.push((gone ? last : x).t - start); start = null; }
    if (closed && start === null) start = x.t; last = x;
  }
  return out;
}

// ---------- the DJ set ----------
// Head motion with slow posture drift removed, on an even 30 Hz grid (from version 1).
function motion(samples, ch) {
  const t0 = samples[0].t, n = Math.floor((samples.at(-1).t - t0) * 30), g = [];
  for (let i = 0, j = 0; i < n; i++) {
    const t = t0 + i / 30; while (j < samples.length - 2 && samples[j + 1].t < t) j++;
    const a = samples[j], b = samples[j + 1] || a, k = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-6, b.t - a.t))); g.push((a[ch] ?? 0) + ((b[ch] ?? 0) - (a[ch] ?? 0)) * k);
  }
  return g.map((x, i) => x - mean(g.slice(Math.max(0, i - 25), i + 26)));
}
// Is the body moving with the beat? People nod, tilt, bounce, sway or rock, so every way the head can move is checked: rotation
// (degrees) and position (cm). For each, the share of its 0.4-4.5 Hz motion at the beat, half or double, above chance; the best
// one that moves visibly wins. size: 1 means clearly visible movement (about 0.4 deg of nod, 0.15 cm of bounce).
const AXES = [['nod', 'pitch', 0.4], ['tilt', 'roll', 0.4], ['turn', 'yaw', 0.6], ['bounce', 'ty', 0.15], ['sway', 'tx', 0.2], ['rock', 'dist', 0.3]];
// Every axis on its own: size in "visible" units, beat 0..1 (0 when it barely moves). null when there is under 4 s to read.
export function axisRhythm(samples, bpm) {
  if (!(samples.length >= 5 * (samples.at(-1)?.t - samples[0]?.t))) return null;   // none, or under 5 looks a second the beat can't be seen; the grid below needs 4 s
  const out = {};
  for (const [name, ch, visible] of AXES) {
    const s = motion(samples, ch), n = s.length; if (n < 120) return null;
    const size = Math.sqrt(mean(s.map(x => x * x))) / visible, res = Math.max(0.1, 30 / n);
    if (size < 0.3) { out[name] = { beat: 0, size }; continue; }
    let total = 0, at = 0, hits = 0, count = 0;
    for (let f = 0.4; f <= 4.5; f += 0.03) {
      let re = 0, im = 0;
      for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)), a = 2 * Math.PI * f * i / 30; re += w * s[i] * Math.cos(a); im += w * s[i] * Math.sin(a); }
      const p = re * re + im * im, on = [0.5, 1, 2].some(k => Math.abs(f - bpm / 60 * k) <= res); total += p; count++; if (on) { at += p; hits++; }
    }
    const chance = hits / count;
    out[name] = { beat: r2(Math.max(0, ((total ? at / total : 0) - chance) / (1 - chance))), size };
  }
  return out;
}
export function rhythm(samples, bpm) {
  const ax = axisRhythm(samples, bpm); if (!ax) return null;
  let best = { with_beat: 0, size: 0, axis: null };
  for (const [name] of AXES) {
    const { beat, size } = ax[name]; if (size < 0.5) continue;
    if (beat * Math.min(1, size) > best.with_beat * Math.min(1, best.size)) best = { with_beat: beat, size: r2(size), axis: name };
  }
  return best;
}
// One stretch of the set (8 bars) -> what the face did. All shares are of the time the face was seen.
export function djWindow(samples, b, bpm, seconds) {
  const span = seenFor(samples), seen = r2(Math.min(1, span / seconds)); if (span < 2) return { seen };
  const share = f => r2(samples.filter(f).length / samples.length);
  const runs = shutRuns(samples, b), blinks = runs.filter(d => d < 0.6).length, closedLong = runs.filter(d => d >= 1).reduce((s, d) => s + d, 0);
  const rh = rhythm(samples, bpm);
  return {
    seen, eyes_closed: r2(closedLong / span), blinks_per_min: Math.round(blinks / span * 60),
    smiling: share(x => smileOf(x, b) > 0.25), small_smile: share(x => { const v = smileOf(x, b); return v > SMALL_SMILE && v <= 0.25; }), laughing: share(x => x.smile - b.smile > 0.25 && x.jaw - b.jaw > 0.08), frowning: share(x => x.frown - b.frown > 0.2),
    looking_away: share(x => x.gazeOff - b.gazeOff > 0.25 || Math.abs(x.yaw - b.yaw) > 20), lean_in_cm: r1(b.dist - mean(samples.map(x => x.dist))),
    head_with_beat: rh?.with_beat ?? null, head_motion: rh?.size ?? null, head_axis: rh?.axis ?? null,
  };
}

// ---------- the DJ brain's inputs ----------
// One bar -> fine face numbers against this listener's resting face, in this order (the brain's saved weights depend on it).
export const FACE = ['seen', 'open_r', 'open_l', 'eye_wide', 'eye_squint', 'blink_rate', 'blink_dur', 'eyes_closed', 'gaze_away', 'gaze_down', 'gaze_move',
  'brow_up', 'brow_out', 'frown', 'smile', 'cheek', 'laugh', 'jaw', 'jaw_move', 'pucker', 'press', 'mouth_frown', 'sneer',
  'nod_beat', 'nod_size', 'tilt_beat', 'tilt_size', 'turn_beat', 'turn_size', 'bounce_beat', 'bounce_size', 'sway_beat', 'sway_size', 'rock_beat', 'rock_size',
  'move_all', 'beat_best', 'fidget', 'still', 'lean', 'move_trend', 'beat_trend'];
const avg = a => { const v = a.filter(Number.isFinite); return v.length ? mean(v) : NaN; };       // like mean, but NaN when nothing was measured
// samples: the whole buffer (seconds). from..to: the trailing 4 bars; blinks use the trailing 30 s. past: this result 4 bars ago, or null.
// Values are NaN when they can't be measured; null means the face was seen less than half the time.
export function barFace(samples, base, bpm, from, to, past) {
  const W = samples.filter(x => x.t >= from && x.t <= to); if (W.length < 2) return null;
  const seen = Math.min(1, seenFor(W) / (to - from)); if (seen < 0.5) return null;
  const K = W.filter(x => !shut(x, base)), span = W.at(-1).t - W[0].t, of = (a, k) => avg(a.map(x => x[k])), D = k => of(W, k) - base[k], share = f => W.filter(f).length / W.length;
  const B = samples.filter(x => x.t >= to - 30 && x.t <= to), bspan = seenFor(B), blinks = shutRuns(B, base).filter(d => d < 0.6);
  let gm = 0, g = K[0]; for (const x of K) if (x.t - g.t >= 0.06) { gm += Math.hypot(x.gazeX - g.gazeX, x.gazeY - g.gazeY); g = x; }   // in steps of at least 0.06 s: more looks would only add up more jitter
  const jaw = W.map(x => x.jaw).filter(Number.isFinite), range = (a, k) => Math.max(...a.map(x => x[k])) - Math.min(...a.map(x => x[k]));
  const blocks = [...Map.groupBy(W, x => Math.floor((x.t - from) / 0.5)).values()].filter(a => a.at(-1).t - a[0].t >= 0.3);
  const ax = axisRhythm(W, bpm), A = ax ? AXES.map(([k]) => ax[k]) : [], nan = !ax;
  const move_all = nan ? NaN : Math.log1p(Math.sqrt(mean(A.map(a => a.size ** 2)))), beat_best = nan ? NaN : Math.max(...A.map(a => a.beat * Math.min(1, a.size)));
  return {
    seen, open_r: of(K, 'openR') / base.openR - 1, open_l: of(K, 'openL') / base.openL - 1, eye_wide: D('wide'), eye_squint: D('squint'),
    blink_rate: bspan < 10 ? NaN : blinks.length / bspan * 60 / 20, blink_dur: blinks.length ? mean(blinks) * 10 : NaN,
    eyes_closed: shutRuns(W, base).filter(d => d >= 1).reduce((s, d) => s + d, 0) / span,
    gaze_away: share(x => x.gazeOff - base.gazeOff > 0.25 || Math.abs(x.yaw - base.yaw) > 20), gaze_down: base.gazeY - of(W, 'gazeY'), gaze_move: gm / span,
    brow_up: D('browUp'), brow_out: D('browOut'), frown: D('frown'), smile: avg(W.map(x => smileOf(x, base))), cheek: D('cheek'),
    laugh: share(x => x.smile - base.smile > 0.25 && x.jaw - base.jaw > 0.08), jaw: D('jaw'), jaw_move: jaw.length ? sd(jaw) : NaN,
    pucker: D('pucker'), press: D('press'), mouth_frown: D('mouthFrown'), sneer: D('sneer'),
    ...Object.fromEntries(AXES.flatMap(([k]) => [[k + '_beat', nan ? NaN : ax[k].beat], [k + '_size', nan ? NaN : Math.log1p(ax[k].size)]])),
    move_all, beat_best, fidget: nan ? NaN : mean(A.map(a => Math.log1p(a.size) * (1 - a.beat))),
    still: blocks.length ? blocks.filter(a => ['pitch', 'yaw', 'roll'].every(k => range(a, k) < 1.5) && ['tx', 'ty', 'dist'].every(k => range(a, k) < 0.5)).length / blocks.length : NaN,
    lean: Math.min(3, Math.max(-3, (base.dist - of(W, 'dist')) / 10)),
    move_trend: past ? move_all - past.move_all : 0, beat_trend: past ? beat_best - past.beat_best : 0,
  };
}
