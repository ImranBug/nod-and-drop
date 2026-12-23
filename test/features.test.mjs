// The DJ brain's face inputs: extract() detail and barFace(), on synthetic MediaPipe results (no camera needed).
import test from 'node:test'; import assert from 'node:assert/strict';
import { extract, baseline, barFace, djWindow, settle, FACE } from '../public/eyes.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, want ${b}`);

test('extract measures each eye on its own and reads the finer blendshapes', () => {
  const W = 640, H = 480, lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 })), at = (i, x, y) => { lm[i] = { x: x / W, y: y / H, z: 0 }; };
  at(468, 300, 200); at(469, 310, 200); at(471, 290, 200); at(159, 300, 194); at(145, 300, 206);      // right eye: iris radius 10, lid gap 12
  at(473, 400, 200); at(474, 412, 200); at(476, 388, 200); at(386, 400, 190); at(374, 400, 210);      // left eye: iris radius 12, lid gap 20
  const sc = { eyeWideLeft: 0.3, eyeWideRight: 0.5, eyeSquintLeft: 0.2, eyeSquintRight: 0.2, eyeLookUpLeft: 0.2, eyeLookUpRight: 0.4, eyeLookDownLeft: 0.1, eyeLookDownRight: 0.1,
    eyeLookOutRight: 0.3, eyeLookInLeft: 0.3, browInnerUp: 0.35, browOuterUpLeft: 0.1, browOuterUpRight: 0.3, cheekSquintLeft: 0.4, cheekSquintRight: 0.2, mouthPucker: 0.15,
    mouthPressLeft: 0.1, mouthPressRight: 0.3, mouthFrownLeft: 0.05, mouthFrownRight: 0.15, noseSneerLeft: 0.1, noseSneerRight: 0.3 };
  const names = ['_neutral', 'browInnerUp', 'cheekPuff', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose', 'mouthFunnel', 'mouthLeft', 'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
    ...['browDown', 'browOuterUp', 'cheekSquint', 'eyeBlink', 'eyeLookDown', 'eyeLookIn', 'eyeLookOut', 'eyeLookUp', 'eyeSquint', 'eyeWide', 'mouthDimple', 'mouthFrown', 'mouthLowerDown', 'mouthPress', 'mouthSmile', 'mouthStretch', 'mouthUpperUp', 'noseSneer'].flatMap(k => [k + 'Left', k + 'Right'])];
  assert.equal(names.length, 52);                                                                       // MediaPipe: _neutral + 51 ARKit shapes (no tongueOut)
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -60, 1];
  const s = extract({ faceLandmarks: [lm], faceBlendshapes: [{ categories: names.map(categoryName => ({ categoryName, score: sc[categoryName] ?? 0 })) }], facialTransformationMatrixes: [{ data: m }] }, 1, W, H);
  near(s.openR, 12 / 20, 1e-9, 'openR'); near(s.openL, 20 / 24, 1e-9, 'openL'); near(s.open, (12 / 20 + 20 / 24) / 2, 1e-9, 'open'); assert.equal(s.dist, 60);
  const want = { wide: 0.4, squint: 0.2, gazeX: 0.3, gazeY: 0.2, browUp: 0.35, browOut: 0.2, cheek: 0.3, pucker: 0.15, press: 0.2, mouthFrown: 0.1, sneer: 0.2 };
  for (const k in want) near(s[k], want[k], 1e-9, k);
});

// 30 frames a second; f(t, frame) overrides a resting face.
const BPM = 128, BARS4 = 4 * 240 / BPM;
const s = (t, o = {}) => ({ t, open: 0.8, openR: 0.8, openL: 0.8, blink: 0.1, smile: 0.02, jaw: 0.05, frown: 0.05, gazeOff: 0.05, wide: 0.1, squint: 0.1, gazeX: 0, gazeY: 0, browUp: 0.1, browOut: 0.1,
  cheek: 0.05, pucker: 0.05, press: 0.05, mouthFrown: 0.02, sneer: 0.01, pitch: 0, yaw: 0, roll: 0, dist: 60, tx: 0, ty: 0, ...o });
const seq = (secs, f = () => ({})) => Array.from({ length: Math.round(secs * 30) }, (_, i) => s(i / 30, f(i / 30, i)));
const base = baseline(seq(8)), bar = (S, past = null) => barFace(S, base, BPM, S.at(-1).t - BARS4, S.at(-1).t, past);
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test('barFace gives exactly the FACE numbers, and each eye\'s size against rest', () => {
  assert.equal(FACE.length, 42);
  const f = bar(seq(10));
  assert.deepEqual(Object.keys(f), FACE); for (const k of FACE) assert.equal(typeof f[k], 'number', k);
  near(f.seen, 1, 0.01); near(f.open_r, 0, 1e-12); near(f.smile, 0, 1e-12); assert.equal(f.laugh, 0); assert.equal(f.move_trend, 0);
  const w = bar(seq(10, () => ({ openR: 0.88, openL: 0.88, open: 0.88, wide: 0.3 })));
  near(w.open_r, 0.1, 1e-9); near(w.open_l, 0.1, 1e-9); near(w.eye_wide, 0.2, 1e-9);
  const one = bar(seq(10, () => ({ openR: 0.88, open: 0.84 }))); near(one.open_r, 0.1, 1e-9); near(one.open_l, 0, 1e-12);
  const old = bar(seq(10).map(({ t, open, blink, smile, jaw, frown, gazeOff, pitch, yaw, roll, dist }) => ({ t, open, blink, smile, jaw, frown, gazeOff, pitch, yaw, roll, dist })));
  assert.ok(Number.isNaN(old.open_r) && Math.abs(old.jaw) < 1e-12, 'samples without the new fields give NaN, not a crash');
});

test('a nod on the beat is movement with the beat; a still head is still, jitter is not', () => {
  const nod = bar(seq(10, t => ({ pitch: 3 * Math.sin(2 * Math.PI * BPM / 60 * t) })));
  assert.ok(nod.nod_beat > 0.5 && nod.nod_size > 0 && nod.beat_best > 0.5 && nod.move_all > 0, JSON.stringify(nod));
  const calm = bar(seq(10)); assert.equal(calm.still, 1); assert.equal(calm.nod_size, 0);
  const jit = bar(seq(10, () => ({ pitch: (rnd() * 2 - 1) * 2, tx: (rnd() * 2 - 1) * 0.5 })));
  assert.ok(jit.still < 0.5 && jit.fidget > calm.fidget && jit.nod_beat < 0.3, JSON.stringify(jit));
});

test('a small smile shows, although MediaPipe scores it near zero; a nod, a turn or a lean is not a smile', () => {
  const PT = { 33: [-45, 30, 0], 263: [45, 30, 0], 61: [-25, -35, 3], 291: [25, -35, 3] }, bs = { categories: [] };   // mm, the head's frame: x to the viewer's right, y up, z to the viewer
  const rot = (p, y) => { const [a, b] = [p, y].map(d => d * Math.PI / 180), [c, s, C, Z] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)]; return [[C, Z * s, Z * c], [0, c, -s], [-Z, C * s, C * c]]; };
  const shot = ({ smile = 0, pitch = 0, yaw = 0, dist = 600 }) => {
    const R = rot(pitch, yaw), k = 600 / dist, lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    for (const [i, [x, y, z]] of Object.entries(PT)) { const c = +i === 61 ? -1 : +i === 291 ? 1 : 0, v = [x + c * 7 * smile, y + Math.abs(c) * 9 * smile, z], q = R.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]); lm[i] = { x: 0.5 + q[0] * k / 640, y: 0.5 - q[1] * k / 480, z: -q[2] * k / 640 }; }
    return extract({ faceLandmarks: [lm], faceBlendshapes: [bs], facialTransformationMatrixes: [{ data: [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, 0, 0, -dist / 10, 1] }] }, 0, 640, 480).grin;
  };
  const rest = shot({}); for (const o of [{ pitch: 12 }, { pitch: -12 }, { yaw: 15 }, { dist: 450 }]) near(shot(o), rest, 0.02, JSON.stringify(o)); assert.ok(shot({ smile: 0.25 }) - rest > 0.15 && shot({ smile: 1 }) - rest > 0.7);
  const b = baseline(seq(8, () => ({ grin: rest }))), w = v => djWindow(seq(15, t => ({ grin: rest + (t > 5 && t < 8 ? v : 0), smile: 0.025 })), b, BPM, 15);
  near(w(0.2).small_smile, 0.2, 0.02); assert.equal(w(0.2).smiling, 0); near(w(0.5).smiling, 0.2, 0.02); assert.equal(w(0.06).small_smile, 0); assert.equal(w(0.5).laughing, 0);
  settle(b, seq(5, () => ({ grin: rest - 0.3 }))); near(b.grin, rest - 0.3, 1e-9, 'a smile at the start is not the resting face'); settle(b, seq(5, () => ({ grin: rest }))); near(b.grin, rest - 0.27, 1e-9);
});

test('blinks: rate and length over the trailing 30 s', () => {
  const S = seq(30, (t, i) => i % 90 >= 30 && i % 90 < 36 ? { blink: 0.9 } : {}), f = bar(S);              // a 0.2 s blink every 3 s: 20 a minute
  near(f.blink_rate, 20 / 20, 0.01); near(f.blink_dur, 2, 1e-6);
  assert.ok(Number.isNaN(bar(S.slice(-240)).blink_rate), 'under 10 s of face is too short for a rate');
  assert.ok(Number.isNaN(bar(seq(30)).blink_dur), 'no blinks, no length'); assert.equal(bar(seq(30)).blink_rate, 0);
});

test('a face seen less than half the time gives null', () => {
  const S = seq(10).filter(x => x.t > 10 - 3); assert.equal(bar(S), null);                                // 3 of the last 7.5 s
  assert.equal(bar(seq(1.9)), null);                                                                      // too short a stretch
  const slow = seq(10, t => ({ pitch: 3 * Math.sin(2 * Math.PI * BPM / 60 * t) })).filter((_, i) => i % 4 === 0), f = bar(slow);   // a 7.5 fps camera
  assert.ok(f && f.nod_beat > 0.5, 'a slow camera still reads the face and the nod');
});

test('lean, laugh, looking away and down, shut eyes', () => {
  const f = bar(seq(10, t => ({ dist: 50, smile: 0.6, jaw: 0.5, yaw: 30, gazeY: -0.2, ...(t > 7 ? { open: 0.1 } : {}) })));
  assert.equal(f.lean, 1); assert.equal(f.laugh, 1); near(f.smile, 0.58, 1e-9); near(f.jaw, 0.45, 1e-9); assert.equal(f.gaze_away, 1); near(f.gaze_down, 0.2, 1e-9);
  near(f.eyes_closed, 3 / 7.5, 0.02);
});

test('past gives the trends: movement picks up after a change', () => {
  const before = bar(seq(10)), now = bar(seq(10, t => ({ pitch: 3 * Math.sin(2 * Math.PI * BPM / 60 * t) })), before);
  near(now.move_trend, now.move_all - before.move_all, 1e-12); assert.ok(now.move_trend > 0 && now.beat_trend > 0.5);
  assert.equal(bar(seq(10)).beat_trend, 0);
});
