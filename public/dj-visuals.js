// The DJ's animation: one hypnotic 3D world per music family, raymarched in WebGL2 at the screen's full device resolution
// (psy marches one mirror wedge of its kaleidoscope and folds the rest onto it), edge-smoothed, bloomed, tone-mapped and
// dithered. Only a canvas past about 6M pixels, or a GPU that misses frames, renders smaller (see the governor). During a
// mix the incoming world flows out from the centre behind a glowing edge, with the next track's name. A steady beat moves nothing: breaks open the
// view up and empty it, builds draw it together, drops release it, and every 32 to 64 bars the world moves on to a new chapter (vibe, below).
// No full-screen strobes: one soft exposure lift per drop at most. Falls back to a simple 2D tunnel without WebGL2.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
// family -> world (0 dub fog, 1 acid liquid, 2 psy fractal, 3 light tunnel, 4 industrial frames, 5 organic cave),
// colours (base, accent, glow, and the one a drop brings in) and P = [speed, shape, variant, variant2]
const F = {
  house:   { w: 5, c: [[1, .42, .14], [.95, .22, .34], [1, .84, .6], [.1, .6, .62]], p: [.65, 1, 0, 0] },
  minimal: { w: 4, c: [[.2, .2, .21], [.9, .78, .4], [1, .9, .72], [1, .16, .04]], p: [.55, .25, 1, 0] },
  dub:     { w: 0, c: [[.04, .22, .42], [.08, .5, .55], [.55, .82, 1], [.42, .3, 1]], p: [.4, 1, 0, 0] },
  techno:  { w: 4, c: [[.36, .4, .47], [.2, .24, .33], [.85, .92, 1], [1, .03, .06]], p: [1, .5, 0, 0] },
  melodic: { w: 3, c: [[.3, .12, .65], [.75, .25, .9], [.8, .72, 1], [.15, .6, 1]], p: [.6, 1, 1, 0] },
  acid:    { w: 1, c: [[.3, .8, .04], [.95, .88, .08], [.85, 1, .45], [1, .05, .4]], p: [.9, 1, 0, 0] },
  trance:  { w: 3, c: [[.04, .4, .9], [.2, .88, 1], [.86, .97, 1], [1, .3, .75]], p: [1.15, 1, 0, 0] },
  psy:     { w: 2, c: [[.7, .1, .9], [.1, .9, .8], [1, .8, 1], [1, .7, .12]], p: [.9, 1, 0, 0] },
  darkpsy: { w: 2, c: [[.65, .03, .05], [.4, .04, .45], [1, .42, .3], [1, .62, .1]], p: [1.2, 1.12, 0, 1] },
};
// a genre name ("Full-on psytrance", "Deep techno" ...) -> family, for fields that only carry a genre
export function familyOf(g) {
  g = String(g || '').toLowerCase();
  return /psy|goa/.test(g) ? (/dark|hi-?tech|forest/.test(g) ? 'darkpsy' : 'psy') : /dub|deep techno/.test(g) ? 'dub' : /acid/.test(g) ? 'acid'
    : /melodic/.test(g) ? 'melodic' : /trance/.test(g) ? 'trance' : /minimal/.test(g) ? 'minimal' : /house/.test(g) ? 'house' : /techno/.test(g) ? 'techno' : null;
}

// ---- what the music asks of the picture, for the worlds here and the booth's LED wall (dj-booth.js) ----
// The engine has read the whole record, so nothing is detected here: each break, build and drop is known bars ahead, with its size.
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, plots = new WeakMap();
// A record's plan, once per record: its drops { s (the break starts), from (the build starts), at, size } and the bars where a new chapter starts.
export function plot(an) {
  let p = plots.get(an); if (p) return p;
  const { cues: c, energy: E, bass: B = E, bars, phrase = 0 } = an, fast = 1 + .6 * ramp(126, 150, an.bpm || 125),   // hard, fast records stay loud all through, so their drops measure small and feel big
     mean = (v, a, b) => { let s = 0, n = 0; for (let i = Math.max(0, a); i < Math.min(bars, b); i++) { s += v[i]; n++; } return n ? s / n : 0; };
  const drops = [...(c.intro >= 8 ? [[0, c.intro]] : []), ...c.breaks].filter(([, e]) => e <= bars - 4).map(([s, e]) => {
    // the size: the length of the break before it, the jump in level and bass across it, and whether it is the record's main drop
    const jump = clamp((mean(E, e, e + 8) - mean(E, s, e) + mean(B, e, e + 8) - mean(B, s, e)) / 1.1), size = clamp((.3 + .5 * ramp(2, 20, e - s) + .2 * (e === c.drop)) * (.3 + .7 * jump) * (s ? 1 : .6) * fast);
    let lo = s; for (let b = s; b <= e - 4; b++) if (mean(E, b, b + 4) <= mean(E, lo, lo + 4)) lo = b;   // the build starts where the break is quietest, by its middle at the latest, and is 16 bars at most
    return { s, at: e, size, from: Math.max(s, e - 16, Math.min(lo, (s + e) / 2)) };
  });
  // chapters: at every big drop, else on a phrase line 32+ bars after the last, never in a build or in the 16 bars before a big drop
  const marks = []; let last = 0;
  for (let b = ((phrase % 8) + 8) % 8; b < bars - 8; b += 4) {
    const big = drops.some(d => d.at === b && d.size >= BIG), soon = drops.some(d => b >= (d.size >= BIG ? Math.min(d.from, d.at - 16) : d.from) && b < d.at);
    if (b && (big || b - last >= 32 && !soon && (b - phrase) % 8 === 0)) { marks.push({ at: b, big }); last = b; }
  }
  plots.set(an, p = { drops, marks }); return p;
}
const BIG = .62;                             // calibration knob: a drop this size changes the scene at once
// The picture's slow controls at a bar (fractions count) of a record. tension: rises through the whole build, the more the bigger the drop to
// come; release: the drop's size, held for 4-8 bars and gone after 8-16; open: a break's emptiness, closing as its build rises;
// hit: the drop itself, whole within its first beat and gone after four bars, also for small ones; ring, glow: the rings of light that run out
// with it, one a bar, or two in a fast record, and how bright they are; chapter: how many have started in this record, and whether the last came with a big drop.
export function feel(an, bar) {
  const { drops, marks } = plot(an); let tension = 0, release = 0, open = 0, chapter = 0, hit = 0, ring = 0, glow = 0;
  for (const { s, from, at, size } of drops) {
    const age = bar - at, fall = 1 - ramp(0, .15, age), up = Math.pow(clamp((bar - from) / (at - from)), 1.4);
    if (bar < s || age > 16) continue;
    tension = Math.max(tension, up * fall * (.4 + .6 * size));
    open = Math.max(open, ramp(s, s + 2, bar) * (1 - .85 * up) * fall * ramp(0, 10, at - s + 2) * (s < 8 ? .6 : 1));   // (an intro is quiet, but the picture must not start out empty)
    if (age > 0) release = Math.max(release, size * ramp(0, .15, age) * (1 - ramp(3 + 5 * size, 8 + 8 * size, age)));
    if (age >= 0 && age < 4) { const n = an.bpm > 135 ? 2 : 1, x = age * n % 1; hit = Math.sqrt(size) * ramp(0, .12, age) * (1 - ramp(.2, 4, age)); ring = 1.3 * (1 - (1 - x) ** 2); glow = Math.sqrt(size) * (1 - x) * (1 - age / 5); }
  }
  for (const m of marks) if (bar >= m.at) chapter++;
  return { tension, release, open, chapter, hit, ring, glow, big: chapter > 0 && marks[chapter - 1].big };
}
// What follows it from frame to frame, shared by both views: the values eased (a new record or a loop can jump), and the chapter. A chapter is 8 dials:
// four from 0 to 1, then scale 0..1, count 0..3, a second motif 0 or 1, arrangement 0..3. The next one grows over the last from the middle:
// over some 4 bars, along the fader in a mix, at once on a big drop. The longer the set, the further the dials reach from the plain scene.
export const mood = { tension: 0, release: 0, open: 0, hit: 0, ring: 0, glow: 0, tone: .5, dense: .5, k: 1, big: false, mix: false, a: null, b: null };   // k: how far dials b have grown over a; mix: b is the incoming record's
const seed = Math.random() * 99; let chN = 0, chKey = null, chAt = 0, chBars = 0, jumpT = 9, at0 = null;
const dials = (n, title, age) => {
  let h = seed; for (const c of String(title)) h = (h * 31 + c.charCodeAt(0)) % 9973;                          // each record has its own variation
  const d = [.618, .7549, .5698, .8191, .6711, .4503, .7245, .3819].map((g, i) => (n * g + seed * (i + 1) * .37 + (h / 9973) * .3) % 1);   // steps that never settle: neighbours differ, and it does not repeat
  return [...d.slice(0, 4), .5 + (d[4] - .5) * (.5 + .5 * age), Math.floor(d[5] * (2 + 2 * age)), +(d[6] < .2 + .5 * age), n ? Math.floor(d[7] * (2.2 + 1.79 * age)) : 0];
};
export function vibe(st, dt) {
  const tr = st.track || {}, mix = st.mixing && typeof st.mixing === 'object' ? st.mixing : null, f = tr.an?.cues ? feel(tr.an, +tr.bar || 0) : { tension: 0, release: 0, open: 0, chapter: 0, hit: 0, ring: 0, glow: 0 }, P = st.knobs || {}, M = mood, v = (k, d) => +(P[k] ?? d);
  const title = mix ? mix.toName : tr.title, key = `${title}|${mix ? '' : f.chapter}`, same = chKey != null && chKey.startsWith(`${title}|`), bar = st.beat?.bar || 0;
  if (chKey == null || bar < chBars - 8) { chN = 0; M.a = M.b = dials(0, title, 0); M.k = 1; chKey = key; chAt = bar; }       // a new set starts plain
  else if (same && (chKey.endsWith('|') || !f.big && bar - chAt < 24)) chKey = key;                             // the mix is over, or this record's last chapter has only just come: it stays
  else if (key !== chKey && (M.k >= 1 && !(+st.next?.inBars <= 16) || f.big && same)) { chKey = key; chAt = bar; M.a = M.b; M.b = dials(++chN, title, 1 - Math.exp(-bar / 700)); M.k = 0; M.big = !mix && same && f.big && !st.calm; }
  if (at0?.t !== tr.title || Math.abs(tr.bar - at0.bar) > 1) jumpT = 0;
  chBars = bar; at0 = { t: tr.title, bar: +tr.bar || 0 };
  M.mix = !!mix && chKey === key;
  const secs = M.big ? 1.1 : mix ? (mix.type === 'cut' ? .6 : 2) : 960 / (+st.beat?.bpm || 125); M.k = Math.min(M.mix ? Math.max(M.k, clamp(+mix.k * 1.1 || 0)) : 1, M.k + dt / secs);
  // a new record's values ease in over a second or two; inside a record they are smooth already, and a drop must land on its beat
  const tau = st.calm ? 2 : (jumpT += dt) < 5 ? 1.2 : .08, e = 1 - Math.exp(-dt / tau), amt = st.calm ? .5 : 1, slow = 1 - Math.exp(-dt / 3);
  for (const k of ['tension', 'release', 'open']) M[k] += (f[k] * (k === 'open' ? 1 : amt) - M[k]) * e;
  // a drop is on its beat, also that of a record still coming in; with reduced motion it only brightens, by release
  const In = mix?.an?.cues && mix.k > .3 ? feel(mix.an, +mix.bar || 0) : null, h = In && In.hit > f.hit ? In : f; for (const k of ['hit', 'ring', 'glow']) M[k] = st.calm ? 0 : h[k];
  if (In) M.release = Math.max(M.release, amt * In.release);
  // the record's character: dark and heavy 0, bright and melodic 1; and how busy it is (both blend along a mix, as the knobs do)
  const tone = clamp(.5 + .9 * (v('mood', .4) - .4) + .5 * (v('bright', .5) - .5) + .15 * (v('pad', .3) + v('arp', .3)) - .18 * (v('drive', .3) + v('rumble', .3)));
  const now = tr.an?.energy?.[Math.floor(+tr.bar || 0)] ?? .6, dense = clamp(.6 * now + .25 * (v('hats', .5) + v('perc', .4)));
  M.tone += (tone - M.tone) * slow; M.dense += (dense - M.dense) * slow;
  return M;
}

const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

const WORLD = `#version 300 es
precision highp float;
uniform vec2 R; uniform float T, Z, ZN, BEAT, BP, LOW, MID, HIGH, TEN, OPN, REL, HIT, TONE, EDGE, SOFT, SIDE;   // TEN, OPN, REL, HIT, TONE: see vibe()
uniform int W, WG; uniform vec3 C1, C2, C3, C4; uniform vec4 P, V, Q; uniform float LT[20]; uniform sampler2D WT; uniform mediump sampler3D NZ;   // V, Q: the chapter's dials, as on the booth's wall
out vec4 o;
#define PI 3.14159265
float gT, gL;
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + 1.), f.x), f.y); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); return texture(NZ, (i + f * f * (3. - 2. * f) + .5) / 32.).r; }   // value noise: one filtered fetch
float sdBox2(vec2 p, vec2 b){ vec2 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, q.y), 0.); }
float sdBox(vec3 p, vec3 b){ vec3 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.); }
vec3 rainbow(float x){ return .5 + .5 * cos(6.2832 * (x + vec3(0, .33, .67))); }
vec3 neon(float x){ float a = .5 + .5 * sin(x), b = .5 + .5 * sin(x * .7 + 2.); return mix(mix(C1, C2, a), C3, b * b * .25) * (.55 + .6 * a * b); }

// ---- distance fields and colours (everything along z repeats every 40, psy's every 400, so that Z can wrap there unseen) ----
float mAcid(vec3 p){
  p.xy *= rot(p.z * .314 * (1. + Q.z) + (p.z - Z) * .22 * TEN + T * .25);   // a build winds the tube up, from the eye on
  float a = atan(p.y, p.x), r = length(p.xy);
  gT = a;
  float w = (.12 + .28 * V.x) * sin((2. + Q.y) * a + p.z * 1.257 - T * 1.7) + (.06 + .2 * V.y) * sin((4. + Q.w) * a - p.z * 2.042 + T * 2.3);
  return (1.45 - .25 * TEN + .3 * REL + w * (1. - .75 * OPN) - r) * .55;
}
float mPsy(vec3 p){
  p.z = mod(p.z, 4.) - 2.;
  vec3 q = p; float s = 1., tr = 9.;
  for (int i = 0; i < 6; i++) {
    q = abs(q) - vec3(1.05, .72, .88) * P.y * (1. + .05 * REL - .04 * TEN);
    q.xy *= rot(.4 + .3 * V.x + .12 * sin(T * .21) + P.w * .35);
    q.yz *= rot(.28 + .24 * V.y);
    q *= 1.45; s *= 1.45;
    tr = min(tr, length(q.xz));
  }
  gT = tr;
  return max(sdBox(q, vec3(1.3, .22, .22)) / s, .5 - length(p.xy));
}
// a chapter's frames: square, round, diamonds or crosses, turned against each other by more or less
float frame(vec2 q, float s){ q = abs(q); return Q.w < .5 ? max(q.x, q.y) - s : Q.w < 1.5 ? length(q) - s * 1.15 : Q.w < 2.5 ? (q.x + q.y) * .7071 - s : min(max(q.x - s * 1.15, q.y - s * .62), max(q.x - s * .62, q.y - s * 1.15)); }
float twist(float id, float sp){ return (P.y * 2.8 * V.x + .35 * TEN) * sin(id * 6.2832 * sp / 40. * (1. + Q.y)); }
float gap(){ return .22 + .25 * V.x + .3 * REL + .2 * OPN - .15 * TEN; }                        // minimal's panels: how far they stand back, and in some chapters every other one from above
vec2 sides(vec2 q, float sd){ return Q.w > .5 && sd < 0. ? q.yx : q; }
float mTech(vec3 p){
  float sp = P.z > .5 ? 4. : 2., id = floor(p.z / sp);
  vec3 q = p; q.z = mod(p.z, sp) - sp * .5; float fr, shell = -sdBox2(p.xy, vec2(2.7, 2.3)); vec2 e;
  if (P.z > .5) { float sd = mod(id, 2.) < 1. ? 1. : -1.; vec3 b = vec3(sides(p.xy, sd), q.z); b.x -= sd * (.95 + gap());
    fr = sdBox(b, vec3(.95, 2.4, .06)); e = vec2(b.x + sd * .95, b.z + .06); }
  else { q.xy *= rot(twist(id, sp)); fr = max(abs(q.z) - .14, max(frame(q.xy, 2.), -frame(q.xy, 1.55))); e = vec2(frame(q.xy, 1.6), q.z + .16); }
  gL = .02 / (.03 + dot(e, e) * 6.);
  gT = id;
  return min(fr, shell);
}
float techLight(float id){ return LT[clamp(int(id - floor(Z / (P.z > .5 ? 4. : 2.))), 0, 19)]; }
float wall(){ return .2 + .4 * V.x + .12 * TEN - .16 * OPN; }   // a break thins the cave's walls out, a build closes them in
float mHouse(vec3 p){
  bool co = Q.w > 1.5 && Q.w < 2.5; vec2 sc = co ? vec2(2) : Q.w > .5 && Q.w < 1.5 ? vec2(1.5, .5) : vec2(1);   // the chapter's cave: winding, tall halls, coral, an open net
  vec3 q = p * vec3((.5 + .5 * Q.x) * sc, .785) + vec3(0, 0, T * .04);
  float g = dot(sin(q), cos(q.zxy)) * (co ? .75 : 1.) + (Q.w > 2.5 ? .55 : 0.);
  gT = g;
  return max((abs(g) - wall()) / (co ? 2. : 1.7), 1.15 + .25 * OPN - .2 * TEN - length(p.xy));
}
float map(vec3 p){ if (W == 1) return mAcid(p); if (W == 2) return mPsy(p); if (W == 4) return mTech(p); return mHouse(p); }
vec3 nrm(vec3 p){ vec2 e = vec2(.003, -.003);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx)); }

// ---- worlds ----
vec3 wDub(vec3 ro, vec3 rd, vec2 p){
  vec3 acc = vec3(0); float tr = 1., t = .4; vec2 core = Q.w < .5 ? vec2(0) : Q.w < 1.5 ? vec2(.32, .1) * (V.y > .5 ? 1. : -1.) : Q.w < 2.5 ? vec2(0, -.12) : vec2(.4, .08);
  p -= core; float thin = .46 - .06 * V.x, thick = .41 - .18 * OPN, tight = .4 + 1.1 * TEN - .15 * REL + .4 * OPN, amb = .13 + .04 * REL - .06 * OPN - .09 * TEN, lit = .45 + .4 * MID + 1.1 * TEN - .05 * REL - .2 * OPN, f1 = .4 + .3 * V.z;
  vec3 c1 = C1 * (.5 + .7 * REL); vec2 wide = Q.w > 1.5 && Q.w < 2.5 ? vec2(.16, 2.2) : vec2(1); bool two = Q.w > 2.5;   // the light: a core, off to one side, a horizon, or two
  for (int i = 0; i < 20; i++) {
    vec3 q = vec3(ro.xy, 0.) + rd * t; q.z += ZN;
    float d = n3(q * f1) * .62 + n3(q * 1.1 + 7.) * .38;
    float den = smoothstep(thin, .9, d) * thick * smoothstep(0., 2.5, t);   // (a cloud right at the eye would wash the whole picture out)
    vec2 c = core * (1. + .25 * t), h = (q.xy - c) * wide;
    float lc = exp(-(two ? min(dot(h, h), dot(q.xy + c, q.xy + c) * 1.6 + .2) : dot(h, h)) * tight);
    acc += tr * den * mix(c1, mix(C2, C3, lc * lc) * .8, lc) * (amb + lc * lit);
    tr *= 1. - den * .35;
    t += .52 + t * .095;
  }
  float r = length(p);
  acc += tr * C3 * .004 / (r * r + .004) * (.4 + .4 * MID + TEN);
  vec2 dq = p * 4. + vec2(0, T * .03); vec2 di = floor(dq); float dh = h21(di);   // drifting dust
  acc += C3 * smoothstep(.05, 0., length(fract(dq) - .5 - (vec2(dh, fract(dh * 9.)) - .5) * .7)) * step(.8 - .25 * OPN, dh) * (.3 + .3 * OPN);
  for (int k = 0; k < 6; k++) {               // dub echoes: translucent shells leaving the core, each fainter
    float ph = fract(BP / 16. - float(k) / 6.), rr = .04 + ph * 1.5, q2 = r / rr;
    acc += mix(C2, C3, .3) * (q2 < 1. ? .012 / sqrt(max(1. - q2 * q2, .015)) : 0.) * mix(vec3(1), C4 * 1.6, REL * step(.5, fract(float(k) * .5))) * (1. - ph) * (1. - ph) * (.3 + MID + 2.2 * REL + .8 * Q.z) * (1. - .7 * OPN);
  }
  return acc + C1 * .015;
}
vec3 wAcid(vec3 ro, vec3 rd){
  float t = 0., d = 1., g = 0.;
  for (int i = 0; i < 60; i++) { d = mAcid(ro + rd * t); g += exp(-abs(d) * 6.); if (d < .0015 * t || t > 20.) break; t += d; }
  vec3 p = ro + rd * t, n = nrm(p);
  float a = gT, fres = pow(1. - max(dot(-rd, n), 0.), 3.);
  vec3 base = mix(C1, C2, .5 + .5 * sin(a * 3. + p.z * .7854 - T));
  vec3 irid = rainbow(dot(n, rd) * 1.3 + a * .25 + T * .05);
  float sp = pow(max(dot(reflect(rd, n), -rd), 0.), 50.);
  vec3 col = base * (.03 + (.3 + .5 * REL - .15 * OPN) * pow(max(dot(n, -rd), 0.), 3.)) + mix(base, irid, .3 + .5 * max(V.w, REL)) * fres * (.9 + .6 * REL) + C3 * sp * 1.2;
  float wl = .95 - .2 * REL + .03 * OPN, nl = 3. + 3. * mod(Q.y + Q.w, 3.);
  col += mix(C3, C4, .9 * Q.z) * smoothstep(wl, wl + .05, sin(a * nl + p.z * 2.513 - T * 4.)) * (.2 + .9 * MID + .1 * REL - .2 * OPN);   // the acid line: one thin thread in a break, wide bands on a drop
  if (Q.z > .5) col += C2 * smoothstep(.9, 1., sin(p.z * 5.027 + T * 2.)) * .35;                          // the second motif: rings along the tube
  col = mix(col, C1 * .01, 1. - exp(-t * .16));
  return col + C2 * g * .006 * (.4 + LOW + TEN + .8 * REL);
}
vec3 wPsy(vec3 ro, vec3 rd){
  float t = .03 * h21(gl_FragCoord.xy + fract(T * 13.) * 89.), d = 1.; vec3 acc = vec3(0);   // jittered start: no step stripes in the glow
  vec3 tint = P.w < .5 ? vec3(1) : V.w < .45 ? vec3(1., .32, .26) : V.w < .75 ? vec3(.8, .34, 1.1) : vec3(1., .62, .2);   // dark psy: embers, and in some chapters violet or amber
  float nh = 3. * V.z + 2. * step(.5, Q.z) * sin(T * .13);   // where in its colours the chapter starts; the second motif lets them run through all
  for (int i = 0; i < 60; i++) {
    vec3 p = ro + rd * t; d = mPsy(p);
    acc += neon(gT * .5 + p.z * .15708 + T * .2 + nh) * .0011 / (.01 + abs(d) * 9.);
    if (d < .0015 || t > 14.) break;
    t += max(d * .75, .012);
  }
  vec3 col = acc * tint * (.45 + .8 * LOW + 1.1 * REL + .5 * TEN - .2 * OPN);
  if (d < .01) {
    vec3 p = ro + rd * t, n = nrm(p);
    vec3 sc = mix(neon(gT * .5 + p.z * .15708 + T * .2 + 1.5 + nh) * tint, C4 * .8, .7 * REL * smoothstep(.3, 1., sin(gT * 2.2 + p.z * .3927 + T * .3)));
    float fr = pow(1. - max(dot(n, -rd), 0.), 4.);
    col += sc * (.03 + (.25 + .5 * REL) * pow(max(dot(n, -rd), 0.), 3.)) + mix(sc, C3, .4 - .3 * REL) * fr * 1.2 + C3 * pow(max(dot(reflect(rd, n), -rd), 0.), 40.) * .5;
  }
  return mix(col, C1 * .015, 1. - exp(-t * .2));
}
vec3 wLight(vec2 p){   // trance (P.z = 0) and its night version, melodic (P.z = 1). The chapter's light: a star, one off to the side, a horizon, a ring
  if (Q.w > .5 && Q.w < 1.5) p -= vec2(V.y > .5 ? .27 : -.27, .08); else if (Q.w > 1.5 && Q.w < 2.5) p *= vec2(.55, 1.6);
  float rl = length(p), r = Q.w > 2.5 ? abs(rl - .3) + .015 : rl, a = atan(p.y, p.x);
  vec2 dir = p / max(rl, 1e-4);
  vec3 col = C1 * .05 * (1. + .5 * TEN + REL);
  float rays = pow(n2(dir * (3. + 5. * V.x) + vec2(T * .15, 0)), 3.) + pow(n2(dir * 11. - vec2(0, T * .1)), 4.) * .7;
  col += mix(C1, mix(C2, C4, .6 * REL * smoothstep(.2, .6, n2(dir * 2. + 9.))), .5 + .3 * REL) * rays * .35 / (r + .25) * (.35 + .5 * MID + TEN + 1.5 * REL - .2 * OPN) * smoothstep(0., .25, r);
  float nl = P.z > .5 ? 0. : 3., few = .62 - .15 * Q.y / 3. - .35 * REL - .15 * TEN + .5 * OPN;
  for (int L = 0; L < 3; L++) {               // hyperspace streaks: hardly any in a break, long ones in a build, a crowd on a drop
    if (float(L) >= nl) break;
    float fl = float(L), N = 36. + fl * 22.;
    float ca = (a / 6.2832 + .5) * N, id = floor(ca), fa = fract(ca) - .5, h = h21(vec2(id, fl * 7.1)), live = smoothstep(few, few + .08, h);
    if (live <= 0.) continue;
    float ph = fract(h * 9.7 + ZN * (.05 + .04 * h)), zz = max(1. - ph, .03);
    float sr = .05 / zz, len = (.012 + .05 * TEN) / (zz * zz);
    float along = smoothstep(sr - len, sr, r) * smoothstep(sr + .004, sr, r);
    float across = smoothstep(min(.0035 / sqrt(zz), .009), 0., abs(fa) * 6.2832 * rl / N);
    col += mix(mix(C2, C3, h), C4, max(Q.z, REL) * step(.6, fract(h * 37.))) * along * across * (.5 + 1.2 * HIGH + .4 * REL) * live * smoothstep(0., .1, ph);
  }
  if (P.z > .5) for (int k = 0; k < 2; k++) { // melodic: flowing spiral ribbons. A break leaves them thin, a build winds them in, a drop spreads them
    float fk = float(k), sa = a * (2. + Q.y) * (k == 1 && Q.z > .5 ? -1. : 1.) + (1.2 + 2. * V.x + fk * .7 + 1.6 * TEN) * log(r + .02) - T * (.3 + fk * .15) + fk * 1.7;
    col += mix(mix(C2, C3, fk * .5 + .2 * sin(r * 4. - T)), C4, .7 * REL * fk) * pow(max(.5 + .5 * cos(sa), 0.), 30. - 20. * REL + 40. * OPN) * smoothstep(.02, .2, r) * (.5 + .9 * MID + .4 * REL - .4 * OPN) * (.6 / (r + .3));
  }
  float sky = P.z > .5 ? .3 + .7 * OPN : OPN; if (sky > .01) for (int k = 0; k < 3; k++) { float fk = float(k);   // and slow aurora, the whole sky of it in a break
    float y = p.y + .25 * sin(p.x * 2.1 + T * .3 + fk * 2.) + .1 * sin(p.x * 5. - T * .5 + fk) - .2 + fk * .22;
    col += mix(C1, C2, fk * .4) * (exp(-abs(y) * 30.) + OPN * .5 * exp(-max(y, 0.) * 5.) * smoothstep(-.02, .05, y)) * (.25 + .5 * MID) * sky * smoothstep(1.2, .2, abs(p.x)); }
  float rr = .06 / max(1. - BEAT * .9, .08);  // a ring of light leaves the centre every four bars
  col += C3 * exp(-pow((r - rr) * 40. / (1. + rr), 2.)) * (1. - BEAT) * smoothstep(0., .12, BEAT) * .5 * LOW * (1. - OPN);
  float core = .007 / (r * r + .006) * (.35 + .35 * MID + 1.2 * TEN - .25 * OPN) * (Q.w > 2.5 ? .45 : 1.);
  col += mix(C3, C2, .3) * core + C3 * exp(-abs(p.y) * 90.) * exp(-abs(p.x) * 1.8) * (.25 + .6 * TEN + .4 * REL);
  return col;
}
vec3 wTech(vec3 ro, vec3 rd){
  float t = 0., d = 1., gl = 0.;
  for (int i = 0; i < 64; i++) { vec3 p = ro + rd * t; d = mTech(p); gl += gL * techLight(gT) * exp(-t * .08); if (d < .002 * t || t > 30.) break; t += d * .95; }
  vec3 p = ro + rd * t, n = nrm(p);
  float sp = P.z > .5 ? 4. : 2., id = floor(p.z / sp); vec3 q = p; q.z = mod(p.z, sp) - sp * .5; q.xy *= rot(twist(id, sp));
  float pan = step(.97, fract(p.z * 1.5)) + step(.97, fract((p.x + p.y) * 1.5)) * .5;
  vec3 col = C1 * (.02 + .28 * pow(max(dot(n, -rd), 0.), 2.)) * (1. - .5 * pan) + C3 * pow(max(dot(reflect(rd, n), -rd), 0.), 30.) * .15;
  float sd = mod(id, 2.) < 1. ? 1. : -1.;
  float strip = P.z > .5 ? (2. + 2. * REL) * smoothstep(.07 + .05 * REL, .0, abs(sides(p.xy, sd).x - sd * gap())) * step(abs(q.z), .1) * step(abs(sides(p.xy, sd).y), 2.4) : smoothstep(.05, .0, abs(frame(q.xy, 1.6))) * step(abs(q.z), .2);
  vec3 hot = mix(C3, C4, .85 * max(step(.5, Q.z) * step(mod(id, 5.), .5), .7 * REL * step(mod(id, 2.), .5)));   // the second motif: every fifth frame in the accent colour; on a drop, every other one
  col += hot * strip * techLight(id) * 1.4;
  col = mix(col, vec3(0), 1. - exp(-t * .09));
  return col + mix(C3, C4, .4 * REL) * gl * .06 * (1. + .6 * REL) + mix(C2, C3, .3) * .006 * (1. + 2. * OPN);
}
vec3 wHouse(vec3 ro, vec3 rd, vec2 p){
  float t = 0., d = 1.;
  for (int i = 0; i < 64; i++) { d = mHouse(ro + rd * t); if (d < .002 * t || t > 16.) break; t += d; }
  vec3 q = ro + rd * t, n = nrm(q);
  float g = gT, ao = clamp(mHouse(q + n * .3) / .3, 0., 1.);
  float wrap = dot(n, -rd) * .5 + .5, rim = pow(clamp(1. + dot(rd, n), 0., 1.), 2.);
  vec3 base = mix(C1, C2, .5 + .5 * sin(g * 2. + q.z * .3142 + T * .2));
  vec3 base2 = base; if (Q.z > .5) base2 = mix(base, C3 * .8, smoothstep(.06, .0, abs(fract(min(abs(g), .97 * wall()) * (3. + Q.y) + q.z * .25) - .5) - .12));   // the second motif: bands of light in the walls (g held to the wall's own value: the ray's small error there gave combs)
  base = mix(base2, base2 * base2 * 1.5, .6 - .6 * TONE); vec3 ld = normalize(vec3(sin(T * .4), .6 * cos(T * .3), -.4)), hv = normalize(ld - rd);
  vec3 col = base * (pow(wrap, 2.) * .7 + .5 * max(dot(n, ld), 0.)) * (.15 + .6 * ao) * (.75 + .55 * REL - .35 * OPN) + C3 * rim * (.4 + .6 * TEN + .3 * REL) * ao + mix(C3, C1, .3) * pow(max(dot(n, hv), 0.), 24.) * .55 * ao;
  col = mix(col, C1 * .03 + C2 * .015, 1. - exp(-t * .22));
  col += C3 * (.006 + .012 * REL) / (dot(p, p) + .006 + .012 * REL) * (.4 + .4 * MID + TEN - .3 * OPN);
  for (int i = 0; i < 2; i++) {               // warm motes drifting in the air
    float fi = float(i);
    vec2 c = p * (3. + fi * 2.5) + vec2(T * .04, -T * .07) * (1. + fi);
    vec2 id = floor(c), f = fract(c) - .5; float h = h21(id + fi * 7.);
    col += C3 * smoothstep(.09, .0, length(f - (vec2(h, fract(h * 13.)) - .5) * .6)) * step(.7, h) * (.12 + .25 * HIGH);
  }
  return col;
}
float fov(){ return 1.3 - .4 * OPN + .45 * TEN - .25 * REL - .3 * HIT; }   // a break widens the view, a build closes it in, a drop throws it open
vec3 world(vec2 p){
  vec2 q = p * rot(T * .035 + TEN * TEN * .25 * sin(T * .7));
  vec3 ro = vec3(.15 * sin(T * .29), .12 * sin(T * .21), Z), rd = normalize(vec3(q, fov()));
  if (W == 0) return wDub(ro, rd, q * fov() / 1.3);
  if (W == 1) return wAcid(ro, rd);
  if (W == 2) { float N = 6. + 2. * max(P.w, Q.y), an = atan(q.y, q.x) + T * .05, r = length(q);   // kaleidoscope fold onto the marched wedge
    an = mod(an, 6.2832 / N); an = abs(an - 3.1416 / N); return texture(WT, (2. + r * R.y * vec2(cos(an), sin(an))) / vec2(textureSize(WT, 0))).rgb; }
  if (W == 3) return wLight(q * fov() / 1.3);
  if (W == 4) return wTech(ro, rd);
  return wHouse(ro, rd, q);
}
void main(){
  if (WG == 1) {   // psy's mirror wedge (pixel (2,2) is the screen centre): the only pixels marched; world() folds the rest onto it
    vec2 b = gl_FragCoord.xy - 2.; float r = length(b), th = atan(b.y, b.x), N = 3.1416 / (6. + 2. * max(P.w, Q.y)), e = max(-th, th - N);
    if (r > .5 * length(R) + 3. || e > 0. && r * sin(min(e, 1.57)) > 3.) discard;   // 3 px past the edges, for the filter
    float rn = r / (.5 * length(R)) - EDGE; if (SIDE > .5 ? rn > SOFT + .07 : rn < -SOFT - .07) discard;   // under the other world
    th = abs(mod(th + N, 2. * N) - N);                                              // beyond an edge: its mirror image
    o = vec4(wPsy(vec3(.15 * sin(T * .29), .12 * sin(T * .21), Z), normalize(vec3(r / R.y * vec2(cos(th), sin(th)), fov()))), 1); return;
  }
  vec2 c = (gl_FragCoord.xy - .5 * R) / (.5 * length(R));
  float r = length(c), a = atan(c.y, c.x);
  float m = smoothstep(EDGE + SOFT, EDGE - SOFT, r + .035 * sin(a * 5. + T * 1.3) + .02 * sin(a * 11. - T * 2.1));
  if (SIDE > .5 ? m <= 0. : m >= 1.) discard;
  vec3 col = world((gl_FragCoord.xy - .5 * R) / R.y) + (h21(gl_FragCoord.xy + fract(T) * 71.) - .5) / 255.;   // dither, for 8-bit buffers
  vec2 pc = (gl_FragCoord.xy - .5 * R) / R.y; if (W == 1 || W == 2 || W == 4) col += mix(C3, C4, .35) * TEN * TEN * .55 * exp(-dot(pc, pc) * (26. - 14. * TEN));   // a build: light at the end of the dark tunnels
  col = max(mix(vec3(dot(col, vec3(.3, .59, .11))), col, mix(.8, 1.15, TONE)), 0.);   // dark, heavy records lose some colour, melodic ones gain it
  o = vec4(col * (1. + .35 * REL + .45 * HIT) + mix(C3, C4, .35) * HIT * HIT * .4 * exp(-dot(pc, pc) * 5.), SIDE > .5 ? m : 1.);   // the drop: a burst of light from the middle
}`;

// B-spline in 4 bilinear taps: a smooth, blockless read of a small texture (no blocks when it is stretched)
const SOFT = `vec3 soft(sampler2D t, vec2 uv, int lod){
  vec2 sz = vec2(textureSize(t, lod)), sp = uv * sz - .5, i = floor(sp), f = sp - i;
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (i - .5 + w1 / g0) / sz, h1 = (i + 1.5 + w3 / g1) / sz;
  float l = float(lod);
  return g0.y * (g0.x * textureLod(t, h0, l).rgb + g1.x * textureLod(t, vec2(h1.x, h0.y), l).rgb)
       + g1.y * (g0.x * textureLod(t, vec2(h0.x, h1.y), l).rgb + g1.x * textureLod(t, h1, l).rgb);
}`;
// the glow, worked out at a quarter of the world buffer's size from its mips
const BLOOM = `#version 300 es
precision highp float;
uniform sampler2D TX; uniform vec2 R;
out vec4 o;
${SOFT}
void main(){ vec2 uv = gl_FragCoord.xy / R; o = vec4(soft(TX, uv, 2) * .45 + soft(TX, uv, 4) * .35 + soft(TX, uv, 6) * .3, 1); }`;

// FXAA on the world buffer: raymarched silhouettes come out stair-stepped, this smooths them before the upscale
const FXAA = `#version 300 es
precision highp float;
uniform sampler2D TX;
out vec4 o;
float lu(vec3 c){ return sqrt(dot(c / (1. + c), vec3(.299, .587, .114))); }
void main(){
  vec2 sz = vec2(textureSize(TX, 0)), p = gl_FragCoord.xy, uv = p / sz;
  ivec2 q = ivec2(p), hi = ivec2(sz) - 1;
  vec3 m = texelFetch(TX, q, 0).rgb;
  float lm = lu(m), nw = lu(texelFetch(TX, clamp(q + ivec2(-1, -1), ivec2(0), hi), 0).rgb), ne = lu(texelFetch(TX, clamp(q + ivec2(1, -1), ivec2(0), hi), 0).rgb),
        sw = lu(texelFetch(TX, clamp(q + ivec2(-1, 1), ivec2(0), hi), 0).rgb), se = lu(texelFetch(TX, clamp(q + ivec2(1, 1), ivec2(0), hi), 0).rgb);
  float mn = min(lm, min(min(nw, ne), min(sw, se))), mx = max(lm, max(max(nw, ne), max(sw, se)));
  if (mx - mn < max(.0156, mx * .063)) { o = vec4(m, 1); return; }
  vec2 d = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  d = clamp(d / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * .03125, 1. / 128.)), -8., 8.) / sz;
  vec3 a = .5 * (textureLod(TX, uv - d / 6., 0.).rgb + textureLod(TX, uv + d / 6., 0.).rgb);
  vec3 b = a * .5 + .25 * (textureLod(TX, uv - d * .5, 0.).rgb + textureLod(TX, uv + d * .5, 0.).rgb);
  float lb = lu(b);
  o = vec4(lb < mn || lb > mx ? a : b, 1);
}`;

const COMP = `#version 300 es
precision highp float;
uniform sampler2D TX, TT, BT; uniform vec2 RS; uniform float T, EDGE, WAVE, WAVEA, TXA, MK, BLOOM, GRAIN; uniform vec3 RING, WAVEC; uniform vec4 TR;
out vec4 o;
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
${SOFT}
// Catmull-Rom in 5 bilinear taps: a sharp upscale of the world buffer (corner taps dropped, weights renormalised)
vec3 sharp(vec2 uv){
  vec2 sz = vec2(textureSize(TX, 0)), sp = uv * sz, t1 = floor(sp - .5) + .5, f = sp - t1;
  vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
  vec2 w12 = w1 + w2, a = (t1 - 1.) / sz, c = (t1 + 2.) / sz, m = (t1 + w2 / w12) / sz;
  vec3 r = textureLod(TX, vec2(m.x, a.y), 0.).rgb * w12.x * w0.y + textureLod(TX, vec2(a.x, m.y), 0.).rgb * w0.x * w12.y + textureLod(TX, m, 0.).rgb * w12.x * w12.y
         + textureLod(TX, vec2(c.x, m.y), 0.).rgb * w3.x * w12.y + textureLod(TX, vec2(m.x, c.y), 0.).rgb * w12.x * w3.y;
  return max(r / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y), 0.);
}
void main(){
  vec2 uv = gl_FragCoord.xy / RS, c = (gl_FragCoord.xy - .5 * RS) / (.5 * length(RS)), k2 = .5 * length(RS) / RS;
  float r = length(c), a = atan(c.y, c.x); vec2 dir = c / max(r, 1e-4);
  float wf = r - WAVE, wv = WAVEA * exp(-wf * wf * 3000.);
  uv -= dir * wv * .025 * k2;
  vec3 col = sharp(uv);
  vec3 b = soft(BT, uv, 0);
  col += max(b - .3, 0.) * BLOOM;
  float rm = r + .035 * sin(a * 5. + T * 1.3) + .02 * sin(a * 11. - T * 2.1);
  if (EDGE > 0. && EDGE < 1.25) col += RING * (exp(-pow((rm - EDGE) * 34., 2.)) * (.7 + .3 * sin(a * 24. + T * 3.)) + exp(-abs(rm - EDGE) * 9.) * .15);
  col += WAVEC * wv * .8;
  col = aces(col * 1.05);
  col *= 1. - .38 * r * r;
  vec2 tu = (gl_FragCoord.xy - TR.xy) / TR.zw;
  if (TXA > 0. && tu.x > 0. && tu.x < 1. && tu.y > 0. && tu.y < 1.) {
    vec4 tx = texture(TT, vec2(tu.x, 1. - tu.y));
    col = mix(col, tx.rgb, tx.a * TXA);
    if (MK >= 0. && tu.y > .1 && tu.y < .1 + 3. / TR.w && abs(tu.x - .5) < .12) col = mix(col, tu.x - .38 < .24 * MK ? RING : vec3(.35), TXA * .9);
  }
  col += (h12(gl_FragCoord.xy + fract(T * 7.) * 97.) + h12(gl_FragCoord.yx * 1.37 + fract(T * 3.) * 61.) - 1.) * GRAIN;   // triangular dither: no banding
  o = vec4(col, 1);
}`;

let gl = null, g2 = null, tried = false, cvs = null, wp, cp, bp2, ap, world, glow, smooth, wedge, fw = 0, fh = 0, txTex, txCanvas, txKey = '', half = false;
let T = 0, travel = 0, wave = null, peek = 0, txa = 0, mk = -1, bp = 0;
// render scale (fraction of the screen's width and height), stepped so the buffer is reallocated only when it really changes
const LV = [.3, .35, .4, .45, .5, .56, .63, .71, .8, .9, 1], BUDGET = 8, START = 2.5e5;   // calibration knobs: GPU ms a frame, and the pixels to start at
let from = null, wasMix = false, lastB = null, lastK = 0, hold = null, holdT = 0, mixAge = 0;
export const pace = { ms: 12, load: 0, busy: null, wait: false };   // the page's shortest time between two pictures (dj.js), the rest a weak card needs, whether two pictures are still being drawn, and whether a still one isn't final yet
export const stats = { scale: 1, gpu: 0 };   // render scale, and GPU ms a frame where the browser can tell
const flow = [0, 0, 0], bins = new Float32Array(64);

// The render-size governor, for the worlds here and the booth's figure (dj-booth-gl.js): the scale of a frame's costly pass. It
// starts small, so that a weak graphics card is never handed a frame it chokes on (that made a listener's whole browser lag), and
// climbs to full resolution, or to `big` pixels, where the card has room. Missed frames step it down, unless the GPU is idling. With the
// timer extension, GPU time over BUDGET for 0.3 s steps it down too: on a sharp screen to one rendered pixel per CSS pixel (Apple GPUs clock
// down under a light load and then read slower than they are), and below that where it is far over. A card still over BUDGET at the smallest size
// gets rests between pictures (pace.load), so that it is free more than half the time. (The 2D booth is no way out: drawn by the
// processor it takes 150 ms a picture where this takes 25.) Without the timer it goes by smooth
// and missed frames alone. One query times the whole frame: on Metal a second one would count the first again.
export function governor(big) {
  let gl, tq, qs = [], fences = [], on = false, lvl = -1, cool = 0, upT = 0, over = 0, slow = 0, cost = 0, seen = 0, age = 0, slipped = false;
  const grow = d => (LV[lvl + d] / LV[lvl]) ** 2, step = d => { if (d < 0) slipped = true; cost *= grow(d); lvl += d; cool = .4; upT = over = slow = seen = 0; };
  const busy = () => { if (gl.isContextLost()) fences = []; while (fences.length && gl.getSyncParameter(fences[0], gl.SYNC_STATUS) === gl.SIGNALED) gl.deleteSync(fences.shift()); return fences.length > 1; };
  return {
    init(g) { gl = g; tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'); qs = []; fences = []; on = slipped = false; lvl = -1; cost = seen = age = 0; },
    begin() { if (on = !!tq && qs.length < 4) { qs.push(gl.createQuery()); gl.beginQuery(tq.TIME_ELAPSED_EXT, qs.at(-1)); } },   // around all of a frame's passes
    end() { if (on) gl.endQuery(tq.TIME_ELAPSED_EXT); fences.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); pace.busy = busy; },
    gpu: () => cost,                                                              // GPU ms a frame, where the browser can tell
    scale(dt, px, dpr) {                                                          // for this frame, whose costly pass is px pixels at full size
      pace.wait = (age += dt) < 3;                                                // a still picture is drawn again until the size has settled
      while (qs.length && gl.getQueryParameter(qs[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = qs.shift(), ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(q);
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) { seen++; cost += (ms - cost) * (ms < cost || !cost ? .2 : .01); }   // its quiet moments: other work on the GPU only ever adds to a reading
      }
      if (lvl < 0) { lvl = 0; while (lvl < LV.length - 1 && px * LV[lvl + 1] ** 2 <= Math.min(big, tq ? START : 2 * START)) lvl++; }
      const floor = dpr < 1.2 ? 0 : LV.findIndex(v => v >= 1 / dpr - .01), hot = seen > 4 && cost > BUDGET * (dpr < 1.2 ? 1.5 : 2.2);
      slow += ((dt > Math.max(1 / 48, pace.ms * .0016)) - slow) * Math.min(1, dt * .8);   // the share of missed frames, against the pace the page asked for
      if ((cool -= dt) <= 0 && dt > 0) {
        over = cost > BUDGET ? over + dt : 0;
        if (lvl > 0 && (slow > .2 && (!tq || cost > BUDGET / 2) || hot)) { let d = -1; while (lvl + d > 0 && (tq ? cost * grow(d) > BUDGET : d > -3)) d--; step(d); }
        else if (lvl > floor && over > .3) step(-1);
        else if (lvl < LV.length - 1 && (tq ? seen > 4 && cost * grow(1) < BUDGET * .85 : slow < .02 && !pace.load && px * LV[lvl + 1] ** 2 <= big)) {
          if ((upT += dt) > (slipped ? tq ? 2 : 5 : .4)) { let d = 1; while (tq && !slipped && lvl + d < LV.length - 1 && cost * grow(d + 1) < BUDGET * .6) d++; step(d); }
        } else upT = 0;
        if (lvl > 0) pace.load = 0;
        else if (tq) { if (seen > 4) pace.load = cost > BUDGET ? Math.min(400, cost * 2.5) : 0; }
        else if (slow > .2) { pace.load = pace.load ? 66 : 32; slow = 0; cool = 1; }   // ponytail: stays until the size is picked again; climb back if anyone misses it
      }
      return LV[lvl];
    },
  };
}
const gov = governor(6e6);

function program(fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error('dj-visuals shader:', gl.getShaderInfoLog(s));
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('dj-visuals link:', gl.getProgramInfoLog(p)); return null; }
  return { p, loc: {} };
}
function set(pr, name, ...v) {
  const l = name in pr.loc ? pr.loc[name] : (pr.loc[name] = gl.getUniformLocation(pr.p, name));
  if (l) [, gl.uniform1f, gl.uniform2f, gl.uniform3f, gl.uniform4f][v.length].call(gl, l, ...v);
}
function texture(filter) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
const buffer = filter => ({ t: texture(filter), f: gl.createFramebuffer() });
function size(rt, w, h) {
  gl.bindTexture(gl.TEXTURE_2D, rt.t);
  gl.texImage2D(gl.TEXTURE_2D, 0, half ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt.t, 0);
}
function draw(pr, rt, w, h) {          // a full-screen pass of pr into rt (null: the screen), reading unit 0 as TX
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt && rt.f); gl.viewport(0, 0, w, h); gl.useProgram(pr.p);
  gl.uniform1i(pr.loc.TX ??= gl.getUniformLocation(pr.p, 'TX'), 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
}
function init(canvas) {
  tried = true; cvs = canvas; fw = 0; txKey = '';
  gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) { pace.load = 0; return; }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; });
  canvas.addEventListener('webglcontextrestored', () => { tried = false; fw = 0; });
  half = !!gl.getExtension('EXT_color_buffer_float'); gov.init(gl);
  wp = program(WORLD); cp = program(COMP); bp2 = program(BLOOM); ap = program(FXAA);
  if (!wp || !cp || !bp2 || !ap) { gl = null; return; }
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  txTex = texture(gl.LINEAR); world = buffer(gl.LINEAR_MIPMAP_LINEAR); glow = buffer(gl.LINEAR); smooth = buffer(gl.LINEAR); wedge = buffer(gl.LINEAR);
  txCanvas = document.createElement('canvas');
  const nz = gl.createTexture(), v = new Float32Array(32 ** 3).map(Math.random);   // dub's fog: random values on a 32-cube lattice, wrapping
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_3D, nz); gl.texImage3D(gl.TEXTURE_3D, 0, gl.R16F, 32, 32, 32, 0, gl.RED, gl.FLOAT, v);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(wp.p); gl.uniform1i(gl.getUniformLocation(wp.p, 'NZ'), 3);
}

// The caption: "Mixing into <track>" during a mix, a quiet "Up next" line before it. Redrawn only when its words change.
function caption(st, words, dpr) {
  const key = words.join('|') + st.W;
  if (key === txKey) return; txKey = key;
  const c = txCanvas, w = c.width = Math.min(st.W, 1300 * dpr), h = c.height = 150 * dpr, g = c.getContext('2d');
  g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 14 * dpr;
  const font = (wt, px) => `${wt} ${px * dpr}px "Familjen Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif`;
  if (words[0] === 'next') {
    g.font = font(500, 15); g.fillStyle = 'rgba(235,238,248,.9)';
    g.fillText(`Up next  ·  ${words[1]}${words[2] ? `  ·  in ${words[2]} bars` : ''}`, w / 2, h * .55);
  } else {
    g.font = font(600, 15); g.fillStyle = 'rgba(225,230,245,.9)';
    g.fillText(words[0].split('').join('\u2009'), w / 2, h * .2);
    g.font = font(700, 42); g.fillStyle = '#fff';
    let s = words[1]; while (s.length > 4 && g.measureText(s).width > w * .92) s = s.slice(0, -2) + '…';
    g.fillText(s, w / 2, h * .5);
    if (words[2]) { g.font = font(500, 15); g.fillStyle = 'rgba(225,230,245,.75)'; g.fillText(words[2], w / 2, h * .76); }
  }
  gl.bindTexture(gl.TEXTURE_2D, txTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
}

export function drawVisuals(canvas, st) {
  if (!tried || canvas !== cvs) init(canvas);
  if (!gl) return draw2D(canvas, st);
  const W = st.W, H = st.H, dpr = st.dpr || 1, calm = !!st.calm, dt = clamp(+st.dt || 0, 0, .1), beat = st.beat || {}, bands = st.bands || {};
  // a kick, bass or hat line that just keeps going is averaged away over two seconds: shaking on every beat is jerky, not musical
  const slow2 = 1 - Math.exp(-dt / 2); [bands.low, bands.mid, bands.high].forEach((v, i) => { flow[i] += ((+v || 0) - flow[i]) * slow2; });
  const [low, mid, high] = flow, bpm = +beat.bpm || 125, pos0 = +beat.pos || 0;
  // the beat position runs on its own at the tempo and is pulled gently towards the engine's, so clock jitter never shows
  if (calm || Math.abs(pos0 - bp) > .5) bp = pos0; else { bp += dt * bpm / 60; bp += (pos0 - bp) * (1 - Math.exp(-dt * 4)); }
  const phase = calm ? 0 : bp / 16 - Math.floor(bp / 16);                        // the light that travels outwards takes four bars
  const mix = st.mixing && typeof st.mixing === 'object' ? st.mixing : null;
  const fam = n => F[n] ? n : null, here = fam(st.family) || fam(familyOf(st.track && st.track.genre)) || 'techno';

  // which worlds: A everywhere, B inside the edge (the incoming track during a mix, or a small seed of the next one)
  if (mix && !wasMix) from = here;
  if (!mix && wasMix && lastB && lastK > .8) { hold = lastB; holdT = 1.5; }   // until the engine's family catches up
  if (hold && (here === hold || (holdT -= dt) <= 0)) hold = null;
  wasMix = !!mix;
  // B can also be the same world in its next chapter, which grows from the middle as an incoming world does, with a softer edge.
  const M = vibe(st, dt), turn = M.k < 1 && !M.mix; let A = mix ? from || here : hold || here, B = null, edge = 0, soft = .03;
  if (mix) { lastB = fam(st.familyTo) || fam(familyOf(st.next && st.next.genre)) || here; lastK = clamp(+mix.k || 0); }
  if (turn) { B = A; soft = .09; edge = -.13 + M.k * 1.33; }
  else if (mix) { B = lastB; edge = Math.max(peek, Math.pow(M.k, .55) * 1.35); }
  else if (st.next && +st.next.inBars <= 16) { const nf = fam(st.next.family) || fam(familyOf(st.next.genre)); if (nf && nf !== A) { B = nf; peek = edge = .015 + .05 * (1 - clamp(+st.next.inBars / 16)); } }
  else peek = 0;

  // music: the spectrum, slowly
  const sp = st.spectrum && st.spectrum.length >= 1024 ? st.spectrum : null;
  if (sp) {
    for (let i = 0; i < 64; i++) { const a = Math.round(Math.pow(2, i / 64 * 10)), b = Math.max(a, Math.round(Math.pow(2, (i + 1) / 64 * 10)) - 1); let m = 0; for (let j = a; j <= b; j++) m = Math.max(m, sp[j]); bins[i] += (m - bins[i]) * slow2; }
  } else for (let i = 0; i < 64; i++) bins[i] = 255 * (i < 8 ? low : i < 40 ? mid : high) * (.7 + .3 * Math.sin(i * 1.7 + T * 3));
  if (st.changed && !calm && B) wave = { t: 0, c: F[B].c[2] };
  const ts = calm ? .15 : 1, kick = calm ? 0 : .25 * low * (1 - M.open);
  T += dt * ts * (1 + M.tension + 1.1 * M.hit);
  travel += dt * ts * .5 * (bpm / 125) * (1 + 1.3 * M.tension + .5 * M.release + 1.6 * M.hit * bpm / 125) * (1 - .6 * M.open) + dt * kick * .5 * ts;

  const k0 = stats.scale = gov.scale(dt, W * H, dpr); stats.gpu = gov.gpu();
  const nw = Math.max(64, Math.round(W * k0)), nh = Math.max(64, Math.round(H * k0));
  if (nw !== fw || nh !== fh) {
    fw = nw; fh = nh; size(world, fw, fh); size(smooth, fw, fh); size(glow, fw >> 2, fh >> 2);
    const rm = Math.hypot(fw, fh) / 2; size(wedge, wedge.w = Math.ceil(rm) + 6, wedge.h = Math.ceil(rm / 2) + 6);   // psy's widest wedge: 30 degrees
  }

  // pass 1: the worlds into the buffer, then its glow (from the mips) and its smoothed edges
  gov.begin();
  gl.bindFramebuffer(gl.FRAMEBUFFER, world.f); gl.viewport(0, 0, fw, fh); gl.useProgram(wp.p);
  set(wp, 'R', fw, fh); set(wp, 'T', T % 1000); set(wp, 'BEAT', phase); set(wp, 'BP', bp % 4096);
  set(wp, 'LOW', calm ? .3 : low); set(wp, 'MID', mid); set(wp, 'HIGH', high);
  set(wp, 'TEN', M.tension); set(wp, 'OPN', M.open); set(wp, 'REL', M.release); set(wp, 'HIT', M.hit); set(wp, 'TONE', M.tone); set(wp, 'EDGE', B ? edge : -9); set(wp, 'SOFT', soft);
  const pass = (name, side) => {
    const f = F[name], dials = side || !turn && !M.mix ? M.b : M.a; gl.uniform1i(wp.loc.W ??= gl.getUniformLocation(wp.p, 'W'), f.w);
    const [c1, c2, c3, c4] = f.c, b = dials[3];                                   // the chapter's palette: as it is, the first two changed over, or with the accent for the second (never mixed: that goes grey)
    set(wp, 'C1', ...(b > .45 && b < .75 ? c2 : c1)); set(wp, 'C2', ...(b < .45 ? c2 : b < .75 ? c1 : c4)); set(wp, 'C3', ...c3); set(wp, 'C4', ...c4); set(wp, 'P', ...f.p); set(wp, 'V', ...dials.slice(0, 4)); set(wp, 'Q', ...dials.slice(4)); set(wp, 'SIDE', side);
    const way = travel * f.p[0] * 3; set(wp, 'Z', way % (f.w === 2 ? 400 : 40)); set(wp, 'ZN', way % 4000);
    if (f.w === 4) {   // the light of each frame ahead, once here and not at every step of every ray: the spectrum, and a wave running out
      const n = f.p[2] ? 4 : 2, z = way % 40 / n, hit = 2.2 * (calm ? .3 : low) * ramp(0, .12, phase) * (1 - ramp(.88, 1, phase)) * (1 - M.open);
      gl.uniform1fv(wp.loc.LT ??= gl.getUniformLocation(wp.p, 'LT'), Float32Array.from({ length: 20 }, (_, i) => { const r = i + .5 - z % 1, x = (r * .045 + .03) * 64 - .5, j = Math.max(0, Math.floor(x)), s = (bins[j] + (bins[j + 1] - bins[j]) * clamp(x - j)) / 255;
        return (.15 + 1.6 * s ** 1.5 * (1 - .5 * f.p[2])) * (1 - .7 * M.open) + hit * Math.exp(-.3 * (r - phase * 9) ** 2)
          + 1.1 * M.open * Math.exp(-.15 * (r - 7) ** 2) + 1.6 * M.tension * ramp(9 - 8 * M.tension, 10, r) + M.release * (.5 + .5 * Math.sin(r * .8 - T)); }));   // a break: one far light. A build: it comes nearer, frame by frame. A drop: all of them
    }
    if (f.w === 2) {   // psy: march its mirror wedge at full resolution first (a 12th to a 16th of the screen)
      const bl = gl.isEnabled(gl.BLEND), wg = wp.loc.WG ??= gl.getUniformLocation(wp.p, 'WG');
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
      gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, wedge.f); gl.viewport(0, 0, wedge.w, wedge.h); gl.uniform1i(wg, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.uniform1i(wg, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, world.f); gl.viewport(0, 0, fw, fh); if (bl) gl.enable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, wedge.t); gl.uniform1i(wp.loc.WT ??= gl.getUniformLocation(wp.p, 'WT'), 1); gl.activeTexture(gl.TEXTURE0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  gl.disable(gl.BLEND);
  if (!B || edge < 1.06 + soft) pass(A, 0);
  if (B && edge > -soft) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); pass(B, 1); gl.disable(gl.BLEND); }
  gl.bindTexture(gl.TEXTURE_2D, world.t); gl.generateMipmap(gl.TEXTURE_2D);
  gl.useProgram(bp2.p); set(bp2, 'R', fw >> 2, fh >> 2); draw(bp2, glow, fw >> 2, fh >> 2);
  draw(ap, smooth, fw, fh);

  // caption
  let target = 0;
  if (mix) {
    caption(st, [mix.type === 'cut' ? 'CUTTING TO' : 'MIXING INTO', String(mix.toName || (st.next && st.next.title) || 'the next track'), st.next && st.next.genre || ''], dpr);
    mixAge += dt; mk = clamp(+mix.k || 0); target = mixAge < 3 ? 1 : clamp((1 - mk) / .15);
  } else {
    mixAge = 0;
    if (st.next && st.next.title && +st.next.inBars <= 16) { caption(st, ['next', String(st.next.title), Math.ceil(+st.next.inBars) || ''], dpr); target = .55; mk = -1; }
  }
  txa += (target - txa) * (1 - Math.exp(-dt / .35)); if (calm) txa = target;
  if (wave) wave.t += dt;
  const wp2 = wave ? wave.t / 1.6 : 1; if (wp2 >= 1) wave = null;

  // pass 2: composite to the screen
  gl.useProgram(cp.p);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, txTex); gl.uniform1i(cp.loc.TT ??= gl.getUniformLocation(cp.p, 'TT'), 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, glow.t); gl.uniform1i(cp.loc.BT ??= gl.getUniformLocation(cp.p, 'BT'), 2);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, smooth.t);
  const tw = txCanvas.width, th = txCanvas.height;
  set(cp, 'RS', W, H); set(cp, 'T', T % 1000); set(cp, 'EDGE', B && !turn ? edge : 0); set(cp, 'RING', ...(B ? F[B].c[2] : [0, 0, 0]));
  set(cp, 'WAVE', wave ? 1.3 * (1 - (1 - wp2) ** 2) : M.glow ? M.ring : 9); set(cp, 'WAVEA', wave ? 1 - wp2 : 1.3 * M.glow); set(cp, 'WAVEC', ...(wave ? wave.c : F[B && edge > .5 ? B : A].c[3]));
  set(cp, 'BLOOM', .55 + .3 * M.open + .3 * M.tension + .35 * M.hit); set(cp, 'GRAIN', 1.5 / 255);
  set(cp, 'TXA', txa > .01 ? txa : 0); set(cp, 'MK', mk); set(cp, 'TR', (W - tw) / 2, H * .3 - th / 2, tw, th);
  draw(cp, null, W, H);
  gov.end();
}

// Without WebGL2: concentric rings in the family's colours, flowing slowly outwards.
function draw2D(canvas, st) {
  g2 ||= canvas.getContext('2d');
  if (!g2) return;
  const { W, H } = st, f = F[st.family] || F[familyOf(st.track && st.track.genre)] || F.techno, [r, g, b] = f.c[2].map(x => Math.round(x * 255));
  const ph = (st.beat && st.beat.pos || 0) / 16 % 1, R = Math.hypot(W, H) / 2;
  g2.fillStyle = '#05050a'; g2.fillRect(0, 0, W, H);
  for (let i = 0; i < 18; i++) {
    const z = ((i + ph) / 18) ** 2.2;
    g2.strokeStyle = `rgba(${r},${g},${b},${(.5 * z).toFixed(3)})`; g2.lineWidth = (1 + 3 * z) * (st.dpr || 1);
    g2.beginPath(); g2.arc(W / 2, H / 2, R * z, 0, Math.PI * 2); g2.stroke();
  }
  if (st.mixing) { g2.fillStyle = '#fff'; g2.textAlign = 'center'; g2.font = `${20 * (st.dpr || 1)}px "Familjen Grotesk", system-ui, sans-serif`; g2.fillText(`Mixing into ${st.mixing.toName || ''}`, W / 2, H * .7); }
}
