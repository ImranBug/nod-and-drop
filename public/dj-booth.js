// DJ booth: a club booth seen through a real perspective camera, drawn on a 2D canvas. Two CDJs and a 2-channel mixer face
// the DJ, as in a real booth (the room sees the backs of the CDJ screens, so both screens are repeated flat in a strip at
// the top), and show the true state of every control (st.decks). The DJ touches a control only for a real move (st.moves):
// the eyes go first, the hand sets off in a minimum-jerk arc over the gear, holds the control while its value changes,
// then lifts and lets go. Between moves the DJ nods, cues the next track in the headphones, looks at the gear or the room,
// and reacts to drops and the listener's keys. ?debug records every frame's hands and head in window.__booth.trace.

import { same, staysOn } from '/dj-hands.js';
import { DJS, STAGE, SCENE_OF, linear, glCanvas, drawScene, drawArms, gpu } from '/dj-booth-gl.js';
import { vibe } from '/dj-visuals.js';

const TAU = Math.PI * 2, DEG = Math.PI / 180, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), lerp = (a, b, t) => a + (b - a) * t;
const FONT = '"Familjen Grotesk", system-ui, -apple-system, "Segoe UI", sans-serif';
const HUE = { house: 28, minimal: 46, dub: 200, techno: 215, melodic: 268, acid: 88, trance: 190, psy: 292, darkpsy: 2 };
const DECK = ['#3ab4ff', '#ff6aa8'];                     // deck 1 / deck 2 accent colours, as on the screens
const UNIT = ['#5fd0b0', '#a98bff'];                     // deck 3 / deck 4, the small units for loops and voices (st.layers)
// the 2D fallback's figure, from a DJ's look (skin is shadow / base / lit)
const tone = (h, k) => '#' + [1, 3, 5].map(i => Math.round(Math.min(255, parseInt(h.slice(i, i + 2), 16) * k)).toString(16).padStart(2, '0')).join('');
const char2D = L => ({ sh: L.body[0], waist: L.body[1] * .85, neck: L.body[2], head: L.head, skin: [tone(L.skin, .6), tone(L.skin, .82), L.skin], hair: L.hair ? L.hairC : tone(L.skin, .75),
  tip: L.trim, shirt: L.shirt, long: L.hair >= 2 && L.hair <= 4 });
let SKIN = null, who = 'woman';                                                          // until st.dj says otherwise
const hairLag = [0, 0], hairP = [0, 0, 0, 0], hairV = [0, 0, 0, 0], sway = [0, 0, 0, 0];   // the ends of the hair: where they are and which way they face, and how that differs from the head

// ---- camera: world in cm, x right, y up, z towards the viewer; table top at y = 0 ----
const CAM = [0, 82, 122], AT = [0, 6, -16];
const nrm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const FW = nrm([AT[0] - CAM[0], AT[1] - CAM[1], AT[2] - CAM[2]]), RT = nrm([-FW[2], 0, FW[0]]);
const UP = [RT[1] * FW[2] - RT[2] * FW[1], RT[2] * FW[0] - RT[0] * FW[2], RT[0] * FW[1] - RT[1] * FW[0]];
let F = 1, OX = 0, OY = 0, flip = false;   // flip: drawing the gear in its own space (the DJ's view of it: x to his right, z towards him)
function P(x, y, z) {
  if (flip) { x = -x; z = -14.5 - z; }      // D1: the gear turned 180 degrees about its centre (z = -7.25) to face the DJ
  const dx = x - CAM[0], dy = y - CAM[1], dz = z - CAM[2], s = F / (dx * FW[0] + dy * FW[1] + dz * FW[2]);
  return [OX + (dx * RT[0] + dy * RT[1] + dz * RT[2]) * s, OY - (dx * UP[0] + dy * UP[1] + dz * UP[2]) * s, s];
}
const PV = v => P(v[0], v[1], v[2]);

// ---- layout ----
const CDJX = [-50, 50], CY = 7, MY = 8, STRIP = [-8, 8];
const ROWZ = { trim: -26, eq2: -20.5, eq1: -15, eq0: -9.5, filter: -3.5, cue: 1.6 }, FADZ = [11.8, 4.8], XFZ = 14.2;
const ECHO = [12.5, 10.5];                               // BEAT FX ON, next to channel 2's fader (B's GEAR: u 12.5, v 6)
const UNITX = [-25, 25], UY = 6, PADX = [-6, -2, 2, 6], PADZ = 11.5, LEVX = 5.5, LEVZ = [7, -3];   // decks 3 and 4, between mixer and CDJs: four pads, a fader (B's GEAR: pad, level)
const eqAngle = db => (db < 0 ? Math.max(db, -26) / 26 : Math.min(db, 6) / 6) * 135 * DEG;
const trimAngle = db => (db >= 0 ? Math.min(db, 9) / 9 : Math.max(db, -24) / 24) * 135 * DEG;   // DJM trim: -inf..+9 dB, 0 at 12 o'clock
const tempoRange = r => Math.abs(r - 1) > .1 ? .16 : .1;

// ---- state ----
const lights = [0, 0], stage = { scene: 0, fade: 0, flow: 0 };   // the LED wall: see STAGE
let energy = 1, wHalf = 0, wDbl = 0, g = null, cvs = null, T = 0, cache = null, cacheKey = '', dropPos = -1e9, prevSec = 'groove', blinkAt = 2, pressT = -99, pressKey = '', fromFam = null, wasMix = false;
// dance styles: sway, hip, nod, nod sharpness, hunch, bounce, shoulder roll, nods per beat, (spare), eyes up
const STYLES = { smooth: [3.2, 2.2, .07, 2.5, 0, 1, .25, 1, 0, 0], tight: [.6, .3, .17, 6, 5, 1.6, 0, 1, 0, 0], trance: [2.2, 1, .06, 3, -1, 1.2, .1, 1, 0, 1], psy: [1.2, .6, .1, 5, 2, 2.2, 1, 1, 0, 0],
  play: [2.8, 1.8, .13, 4, 0, 2.6, .9, 1, 0, .2] };   // play: a DJ's own bouncy, playful flavour (never a genre's)
const STYLE_OF = { house: 'smooth', dub: 'smooth', minimal: 'tight', techno: 'tight', acid: 'tight', melodic: 'trance', trance: 'trance', psy: 'psy', darkpsy: 'psy' };
const style = STYLES.tight.slice();
const lerpHue = (a, b, t) => a + ((((b - a) % 360) + 540) % 360 - 180) * t;
// a genre name ("Full-on psytrance", "Deep techno" ...) -> family
const familyOf = g => { g = String(g || '').toLowerCase(); return /psy|goa/.test(g) ? (/dark|hi-?tech|forest/.test(g) ? 'darkpsy' : 'psy') : /dub|deep techno/.test(g) ? 'dub' : /acid/.test(g) ? 'acid'
  : /melodic/.test(g) ? 'melodic' : /trance/.test(g) ? 'trance' : /minimal/.test(g) ? 'minimal' : /house/.test(g) ? 'house' : /techno/.test(g) ? 'techno' : null; };
const pose = { yaw: 0, pitch: .3, roll: 0, lean: [0, 0, 0], smile: 0, brow: 0, open: 0, lid: 0, lift: 0, still: 0, gx: 0, gy: .4 };
const hands = [-1, 1].map(side => ({ side, tip: null, dir: null, back: null, off: null, curl: null, vt: [0, 0, 0], job: null, ret: null, ph: 'f', pose: 'flat', grip: 0, front: 1, v: {},
  free: { p: null }, vf: { p: [0, 0, 0], 0: [0, 0, 0], 1: [0, 0, 0], 2: [0, 0, 0], 3: [0, 0, 0, 0, 0, 0] }, el: null, wrIK: null, end: null, cp: null, frame: null }));
// every pose change goes through a critically damped spring: it starts and stops smoothly, never jumps (w: how quick)
const pv = {}, leanV = [0, 0, 0];
// ---- physics of the hands and head (booth-motion 2.1 and 4.5) ----
const mj = x => { x = clamp(x); return x * x * x * (10 - 15 * x + 6 * x * x); };   // minimum jerk (Flash & Hogan 1985), 0..1
const GRASP = { knob: .15, fader: .1, press: .06, jog: .08, phones: .12 };            // s from arriving to holding
const kindOf = w => /^(eq|filter|trim|browse|load)/.test(w) ? 'knob' : /fader|level|xf|tempo/.test(w) ? 'fader' : w === 'jog' ? 'jog' : w === 'phones' ? 'phones' : 'press';
// s: the shortest minimum-jerk reach along d (cm) from a hand already moving at v (cm/s) inside 2.2 m/s and 9 m/s2: its speed halfway, and its two peaks of acceleration
const quickest = (d, v) => { let t = .15; while (t < 2 && (len(sub(mul(d, 1.875 / t), mul(v, .44))) > 220 || [.68, .33].some(k => 5.77 / t * len(sub(mul(d, 1 / t), mul(v, k))) > 900))) t += .01; return t; };
const reach = (d, w, v) => Math.max(quickest(d, v), .08 + .1 * Math.log2(len(d) / w + 1));   // Fitts' law, urgent
const HEADW = 250 * DEG;                                                             // the head's top speed, rad/s
const TOUCH = { grip: [9.5, 2.4, -6.1], push: [17.5, 3.5, -.2], point: [17.5, 3.6, .2], cup: [11.6, 0, -1.9] };   // where each pose's fingertips are (the SDF hand's own curls); on a cup, the fingers' first bones
const units = [0, 1].map(() => ({ lit: 0, pads: [0, 0, 0, 0], tail: 1, pos: 0, word: '' }));   // the lights of decks 3 and 4: they fade, never switch
let jobs = [], seq = 0, turn = { id: null }, lastHead = [0, 57, -48];
const trace = /[?&]debug\b/.test(location.search) ? (window.__booth = { trace: [], jobs: {} }) : null;   // ?debug: M1-M4 are measured on this
// a critically damped spring with its acceleration capped at 10 m/s2 and its speed at 2.2 m/s: free hands stay inside M1 and M2
function follow(x, v, to, w, dt) {
  const x0 = x.slice(), v0 = v.slice();
  for (let j = 0; j < 3; j++) spring(x, v, j, to[j], w, dt);
  let dv = sub(v, v0), k = len(dv) / (1000 * dt); if (k > 1) dv = mul(dv, 1 / k);
  let nv = add(v0, dv); k = len(nv) / 220; if (k > 1) nv = mul(nv, 1 / k);
  for (let j = 0; j < 3; j++) { v[j] = nv[j]; x[j] = x0[j] + (v0[j] + nv[j]) / 2 * dt; }
}
const spring = (o, v, k, to, w, dt) => { const x = o[k] - to, a = ((v[k] || 0) + w * x) * dt, e = Math.exp(-w * dt); o[k] = to + (x + a) * e; v[k] = ((v[k] || 0) - w * a) * e; };
// finger curls (index, middle, ring, little), thumb curl, spread
const FINGERS = { flat: [.12, .12, .15, .2, .2, .35], grip: [.75, .85, 1.1, 1.2, .75, 0], push: [.04, .95, 1.15, 1.25, .8, 0], fist: [1.45, 1.5, 1.5, 1.5, 1, 0],
  open: [0, 0, .02, .05, 0, 1], cup: [.32, .34, .36, .4, .3, .25], point: [0, 1.1, 1.3, 1.35, .9, .1] };
const wavePaths = new WeakMap(), ledCtx = Object.assign(document.createElement('canvas'), { width: 48, height: 18 }).getContext('2d', { willReadFrequently: true }), led = new ImageData(48, 18);
ledCtx.canvas.width = 48; ledCtx.canvas.height = 18;
const rgbOf = h => [0, 8, 4].map(n => { const k = (n + h / 30) % 12; return .5 - .5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); });   // hsl(h, 100%, 50%) as 0..1

// ---- drawing helpers ----
const path = pts => { g.beginPath(); for (let i = 0; i < pts.length; i++) i ? g.lineTo(pts[i][0], pts[i][1]) : g.moveTo(pts[i][0], pts[i][1]); g.closePath(); };
const fill = (pts, f, s, lw = 1) => { path(pts); if (f) { g.fillStyle = f; g.fill(); } if (s) { g.strokeStyle = s; g.lineWidth = lw; g.stroke(); } };
const polyline = pts => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); };
const line = (a, b, c, w) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); };
const rings = new Map();   // full rings at fixed spots don't move: the camera is fixed after the fit (cleared on refit)
const ring = (x, y, z, r, n = 24, a0 = 0, a1 = TAU) => { const key = a0 === 0 && a1 === TAU ? `${+flip}${x},${y},${z},${r},${n}` : null; if (key) { const m = rings.get(key); if (m) return m; if (rings.size > 3000) rings.clear(); }
  const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push(P(x + Math.cos(a) * r, y, z + Math.sin(a) * r)); } if (key) rings.set(key, o); return o; };
const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
const glow = (x, y, r, c) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, c); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); };
// draw on a horizontal plane at (x, y, z): 1 unit = 1 mm
function onPlane(x, y, z) { const o = P(x, y, z), a = P(x + .1, y, z), b = P(x, y, z + .1); g.setTransform(a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], o[0], o[1]); }
function label(s, x, z, y, size = 8, color = '#8d93a3', align = 'center', weight = 600) {
  onPlane(x, y, z); g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
}
// a box: top, front (towards camera) and the side facing the centre
function box(x0, x1, y0, y1, z0, z1, top, front, side) {
  if (side) x0 + x1 > 0 ? fill([P(x0, y1, z0), P(x0, y1, z1), P(x0, y0, z1), P(x0, y0, z0)], side) : fill([P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1), P(x1, y0, z0)], side);
  const zf = flip ? z0 : z1;
  fill([P(x0, y1, zf), P(x1, y1, zf), P(x1, y0, zf), P(x0, y0, zf)], front);
  fill([P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], top);
}
function cyl(x, z, y0, y1, r, side, top, n = 18) {
  const a = flip ? Math.PI : 0;              // the half that faces the camera
  fill(ring(x, y0, z, r, n, a, a + Math.PI).concat(ring(x, y1, z, r, n, a + Math.PI, a)), side);
  const t = ring(x, y1, z, r, n * 2); fill(t, top); return t;
}
// a knob on a panel at height y: skirt, rubber cap, white pointer (12 o'clock points away from the viewer)
function knob(x, z, y, ang, r = 1.7, cap = '#2b2e37', arcCol) {
  if (arcCol && Math.abs(ang) > .03) {
    const a0 = -Math.PI / 2, a1 = ang - Math.PI / 2;
    g.strokeStyle = arcCol; g.lineWidth = Math.max(1.2, .3 * P(x, y, z)[2]); g.lineCap = 'round'; polyline(ring(x, y + .05, z, r * 1.5, 16, Math.min(a0, a1), Math.max(a0, a1)));
  }
  cyl(x, z, y, y + .35, r * 1.22, '#0b0c10', '#17191f');
  const c0 = P(x - r, y + 1, z), c1 = P(x + r, y + 1, z), sg = g.createLinearGradient(c0[0], 0, c1[0], 0);
  sg.addColorStop(0, '#121318'); sg.addColorStop(.6, '#3a3d48'); sg.addColorStop(1, '#1c1e25');
  cyl(x, z, y + .35, y + 1.8, r, sg, cap);
  const k = Math.sin(ang), c = Math.cos(ang), a = P(x + k * r * .2, y + 1.8, z - c * r * .2), b = P(x + k * r * .92, y + 1.8, z - c * r * .92);
  g.lineCap = 'round'; line(a, b, '#f4f6fa', Math.max(1.4, .3 * a[2]));
}
function button(x, z, y, r, lit, col, txt) {
  const p = P(x, y + .5, z);
  if (lit > .01) { g.globalCompositeOperation = 'lighter'; glow(p[0], p[1], r * 3.2 * p[2], col.replace('A', (.45 * lit).toFixed(3))); g.globalCompositeOperation = 'source-over'; }
  cyl(x, z, y, y + .5, r, '#0d0e12', lit > .01 ? col.replace('A', (.35 + .65 * lit).toFixed(3)) : '#262830', 16);
  fill(ring(x, y + .52, z, r * .72, 20), lit > .01 ? col.replace('A', (.25 + .75 * lit).toFixed(3)) : '#2f323b');
  if (txt) label(txt, x, z, y + .55, r * 6, lit > .5 ? '#101114' : '#9aa0ad', 'center', 700);
}

// ---- the static parts (table, bodies, panels, slots, print) are cached and redrawn only on resize ----
function staticLayer(W, H, hue, four) {
  const c = cache || document.createElement('canvas'); c.width = W; c.height = H; cache = c;
  const keep = g; g = c.getContext('2d');
  // table: top, front face with an LED strip
  const tl = P(-120, 0, -42), tr = P(120, 0, -42), fl = P(-120, 0, 21), fr = P(120, 0, 21);
  let gr = g.createLinearGradient(0, tl[1], 0, fl[1]); gr.addColorStop(0, '#0e0f14'); gr.addColorStop(1, '#1b1c23');
  fill([tl, tr, fr, fl], gr);
  gr = g.createLinearGradient(0, fl[1], 0, H); gr.addColorStop(0, '#15161c'); gr.addColorStop(.1, '#0b0b10'); gr.addColorStop(1, '#050507');
  fill([fl, fr, [fr[0], H + 10], [fl[0], H + 10]], gr);
  line(fl, fr, '#33353f', Math.max(1, .4 * fl[2]));
  // gear feet shadows, then the gear itself, in its own space
  flip = true; g.fillStyle = 'rgba(0,0,0,.55)';
  for (const [x0, x1] of [[CDJX[0] - 17, CDJX[0] + 17], [-16, 16], [CDJX[1] - 17, CDJX[1] + 17]]) fill([P(x0, 0, -31), P(x1, 0, -31), P(x1 + 1, 0, 18), P(x0 - 1, 0, 18)], 'rgba(0,0,0,.5)');
  // CDJ bodies
  for (let i = 0; i < 2; i++) {
    const cx = CDJX[i];
    gr = g.createLinearGradient(0, P(cx, CY, -30)[1], 0, P(cx, CY, 16)[1]); gr.addColorStop(0, '#1a1c22'); gr.addColorStop(1, '#25272f');
    box(cx - 16, cx + 16, 0, CY, -30, 16, gr, '#121318', '#0d0e12');
    line(P(cx - 16, CY, 16), P(cx + 16, CY, 16), '#3b3e49', 1.2);
    // the tilted screen faces the DJ: the room sees the housing's back, behind the crowd's screen
    const h0 = P(cx - 15, CY, -16), h1 = P(cx + 15, CY, -16), h2 = P(cx + 15, CY + 6.5, -29.5), h3 = P(cx - 15, CY + 6.5, -29.5);
    fill([h3, h2, h1, h0], '#07080c'); fill([P(cx - 15, CY, -29.5), P(cx + 15, CY, -29.5), h2, h3], '#15161b', '#2b2d35', 1);
    // jog base, tempo slot, labels
    const jb = ring(cx - 1, CY + .02, 1.5, 11.6, 48); fill(jb, '#0b0c0f', '#2a2c34', 1);
    const sx = cx + 13.6; fill([P(sx - .35, CY + .02, -6), P(sx + .35, CY + .02, -6), P(sx + .35, CY + .02, 13), P(sx - .35, CY + .02, 13)], '#040405');
    for (let k = 0; k <= 8; k++) { const z = lerp(-6, 13, k / 8); line(P(sx + .9, CY + .02, z), P(sx + (k === 4 ? 1.9 : 1.4), CY + .02, z), k === 4 ? '#8d93a3' : '#4a4e5a', 1); }
    label('TEMPO', sx, -7.6, CY + .02, 6.5); label(`DECK ${i + 1}`, cx - 12.5, -14.4, CY + .02, 7, DECK[i]);
    label('CUE', cx - 12.5, 6.7, CY + .02, 6); label('PLAY', cx - 12.5, 15.4, CY + .02, 6);
    label('IN    OUT', cx - 10.5, -9.6, CY + .02, 5.5); label('BROWSE', cx + 13.4, -15, CY + .02, 5.5);
  }
  if (four) for (let i = 0; i < 2; i++) unitBody(i);
  // mixer body
  gr = g.createLinearGradient(0, P(0, MY, -30)[1], 0, P(0, MY, 16)[1]); gr.addColorStop(0, '#1d1f26'); gr.addColorStop(1, '#2a2c35');
  box(-15.5, 15.5, 0, MY, -31, 16.5, gr, '#121318');
  line(P(-15.5, MY, 16.5), P(15.5, MY, 16.5), '#454956', 1.2);
  label(four ? 'DJM · 4' : 'DJM · 2', 0, -29.4, MY, 7, '#6d7383', 'center', 700);
  for (let i = 0; i < 2; i++) {
    const x = STRIP[i], lx = i ? 12.6 : -12.6;
    label(`CH ${i + 1}`, x, -29.4, MY, 7, DECK[i]);
    for (const [k, t] of [['trim', 'TRIM'], ['eq2', 'HI'], ['eq1', 'MID'], ['eq0', 'LOW'], ['filter', 'COLOR']]) {
      label(t, lx, ROWZ[k], MY, 6);
      for (let j = 0; j <= 10; j++) { const a = (-135 + 27 * j) * DEG, r = 2.75; fill(ring(x + Math.sin(a) * r, MY + .01, ROWZ[k] - Math.cos(a) * r, .12, 6), j === 5 ? '#9aa0ad' : '#4b4f5b'); }
    }
    fill([P(x - .3, MY + .01, FADZ[1] - .6), P(x + .3, MY + .01, FADZ[1] - .6), P(x + .3, MY + .01, FADZ[0] + .6), P(x - .3, MY + .01, FADZ[0] + .6)], '#030304');
    for (let k = 0; k <= 10; k++) { const z = lerp(FADZ[1], FADZ[0], k / 10); line(P(x + 1.6, MY + .01, z), P(x + 2.3, MY + .01, z), '#454955', 1); }
  }
  label('BEAT FX', 0, -25, MY, 5.5); label('LEVEL', 0, -19.3, MY, 5.5);
  fill([P(-7, MY + .01, XFZ - .3), P(7, MY + .01, XFZ - .3), P(7, MY + .01, XFZ + .3), P(-7, MY + .01, XFZ + .3)], '#030304');
  label('A', -8.3, XFZ, MY, 6); label('B', 8.3, XFZ, MY, 6);
  g = keep; flip = false;
}

// deck 3 or 4 without its lights: a small sampler, the CDJs' depth, with its screen's stand at the room's side
function unitBody(i) {
  const cx = UNITX[i], y = UY + .02, col = UNIT[i];
  fill([P(cx - 8.7, 0, -31), P(cx + 8.7, 0, -31), P(cx + 9, 0, 18), P(cx - 9, 0, 18)], 'rgba(0,0,0,.5)');
  const gr = g.createLinearGradient(0, P(cx, UY, -30)[1], 0, P(cx, UY, 16)[1]); gr.addColorStop(0, '#22252d'); gr.addColorStop(1, '#30333d');
  box(cx - 8.5, cx + 8.5, 0, UY, -30, 16, gr, '#121318', '#0d0e12');
  line(P(cx - 8.5, UY, 16), P(cx + 8.5, UY, 16), col, 1.4);
  fill([P(cx - 8.1, y, 9.2), P(cx + 8.1, y, 9.2), P(cx + 8.1, y, 13.8), P(cx - 8.1, y, 13.8)], '#0d0e12');
  for (const x of PADX) box(cx + x - 1.7, cx + x + 1.7, UY, UY + .9, PADZ - 1.7, PADZ + 1.7, '#3a3e49', '#1b1d24');
  const metal = g.createLinearGradient(0, P(cx, UY, -4)[1], 0, P(cx, UY, 7)[1]); metal.addColorStop(0, '#5b606d'); metal.addColorStop(.5, '#2a2d35'); metal.addColorStop(1, '#4d515d');
  cyl(cx - 2.6, 1.6, UY, UY + .8, 5.2, '#0d0e12', metal, 24); fill(ring(cx - 2.6, UY + .82, 1.6, 4.6, 40), '#07080c', '#17191f', 1);
  for (let k = 0; k < 4; k++) line(P(cx - 7, y, -13 - 1.7 * k), P(cx + 7, y, -13 - 1.7 * k), '#0b0c10', Math.max(1, .55 * P(cx, UY, -15)[2]));   // vents
  for (const [x, z] of [[-7.6, -9.6], [7.6, -9.6], [-7.6, 15], [7.6, 15]]) fill(ring(cx + x, y, z, .32, 10), '#0b0c10', '#4b4f5b', .8);
  const lx = cx + LEVX; fill([P(lx - .35, y, LEVZ[1] - .7), P(lx + .35, y, LEVZ[1] - .7), P(lx + .35, y, LEVZ[0] + .7), P(lx - .35, y, LEVZ[0] + .7)], '#040405');
  for (let k = 0; k <= 5; k++) { const z = lerp(LEVZ[0], LEVZ[1], k / 5); line(P(lx + 1.7, y, z), P(lx + 2.4, y, z), '#5a5f6d', 1); }
  label(`DECK ${i + 3}`, cx - 2.6, -7, y, 11, col, 'center', 700); label('LEVEL', lx, -5.6, y, 6);
}

// ---- room: dark club, LED wall and light beams behind the DJ, all reacting to the bass ----
function room(S, W, H, hue) {
  g.fillStyle = '#06060a'; g.fillRect(0, 0, W, H);
  const beatK = lights[0];
  // LED wall (dim, so the controls stay the focus)
  const a = P(-260, 150, -150), c = P(260, -60, -150), t = S.calm ? T * .2 : T, mid = lights[1], id = led.data, [hr, hg, hb] = rgbOf(hue);
  for (let j = 0; j < 18; j++) for (let i = 0; i < 48; i++) {
    const u = (i + .5) / 48 - .5, v = (j + .5) / 18 - .6, r = Math.hypot(u * 2.4, v), w = .5 + .5 * Math.sin(r * 16 - t * 1.6 + Math.sin(u * 9 + t * .3));
    const k = Math.min(1, Math.pow(w, 5) * (.3 + 1.1 * beatK + .5 * mid) + .04) * 255, o = (j * 48 + i) * 4;
    id[o] = hr * k; id[o + 1] = hg * k; id[o + 2] = hb * k; id[o + 3] = 255;
  }
  ledCtx.putImageData(led, 0, 0); g.globalAlpha = .55; g.imageSmoothingEnabled = true; g.drawImage(ledCtx.canvas, a[0], a[1], c[0] - a[0], c[1] - a[1]); g.globalAlpha = 1;
  // haze and beams from the rig
  g.globalCompositeOperation = 'lighter';
  const hz = P(0, 60, -110); glow(hz[0], hz[1], W * .45, hsl(hue, 70, 45, .1 + .12 * beatK + .1 * S._build));
  const rigY = P(0, 160, -130)[1];
  for (let i = 0; i < 6; i++) {
    const x = W * (.08 + .168 * i), sw = (S.calm ? .15 : 1) * Math.sin(t * (.35 + .07 * i) + i * 2.1) * (.45 + .4 * S._build), len = H * 1.25;
    const al = (.045 + .12 * beatK + .08 * S._drop) * (S.section === 'break' ? .5 : 1), lg = g.createLinearGradient(x, rigY, x + Math.sin(sw) * len, rigY + Math.cos(sw) * len);
    lg.addColorStop(0, hsl((hue + (i % 2 ? 30 : -20) + 360) % 360, 90, 65, al)); lg.addColorStop(1, hsl(hue, 90, 65, 0));
    g.fillStyle = lg; g.beginPath(); g.moveTo(x, rigY);
    g.lineTo(x + Math.sin(sw - .07) * len, rigY + Math.cos(sw - .07) * len); g.lineTo(x + Math.sin(sw + .07) * len, rigY + Math.cos(sw + .07) * len); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#0b0b10'; g.fillRect(0, rigY - 10 * S._u, W, 12 * S._u);
  for (let i = 0; i < 6; i++) { const x = W * (.08 + .168 * i); g.fillStyle = hsl(hue, 80, 70, .5 + .4 * beatK); g.beginPath(); g.arc(x, rigY, 3.5 * S._u, 0, TAU); g.fill(); }
}

// ---- the DJ ----
// head-local point (cm; x right, y up, z out of the face) -> screen offset, after yaw, pitch (down > 0)
function hp(x, y, z) {
  const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch);
  const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
  return [x1, -(y * cp - z1 * sp), y * sp + z1 * cp];
}
function drawDJ(S, J, hue, C) {
  const sh = J.sh.map(PV), nk = PV(J.neck), hd = PV(J.head), s = nk[2], hips = [P(J.hipX - C.waist - 1, -14, -50), P(J.hipX + C.waist + 1, -14, -50)];
  if (C.long) { g.save(); g.translate(hd[0], hd[1]); g.rotate(pose.roll); g.scale(hd[2], hd[2]); backHair(C); g.restore(); }
  // headphones band runs behind the neck, so it goes first
  const cl = PV(J.cupL), cr = PV(J.cupR);
  g.strokeStyle = '#1d1e25'; g.lineWidth = 2.2 * s; g.lineCap = 'round';
  g.beginPath(); g.moveTo(cl[0], cl[1]); g.quadraticCurveTo((cl[0] + cr[0]) / 2, Math.max(cl[1], cr[1]) + 3 * s * (1 - pose.lift) - 8 * s * pose.lift, cr[0], cr[1]); g.stroke();
  // torso: rounded shoulders around the arm joints, shaded as a volume (lit from the gear below, rim light from the room)
  const [l, r] = sh;
  g.beginPath(); g.moveTo(nk[0] - 5.5 * s, nk[1] + .5 * s);
  g.bezierCurveTo(l[0] + 6 * s, l[1] - 4.5 * s, l[0] - 2 * s, l[1] - 5 * s, l[0] - 4.5 * s, l[1] + 1 * s);
  g.quadraticCurveTo(l[0] - 5.5 * s, l[1] + 8 * s, l[0] - 2.5 * s, l[1] + 14 * s); g.lineTo(hips[0][0], hips[0][1]);
  g.lineTo(hips[1][0], hips[1][1]); g.lineTo(r[0] + 2.5 * s, r[1] + 14 * s); g.quadraticCurveTo(r[0] + 5.5 * s, r[1] + 8 * s, r[0] + 4.5 * s, r[1] + 1 * s);
  g.bezierCurveTo(r[0] + 2 * s, r[1] - 5 * s, r[0] - 6 * s, r[1] - 4.5 * s, nk[0] + 5.5 * s, nk[1] + .5 * s); g.closePath();
  g.fillStyle = C.shirt; g.fill();
  const cx = (l[0] + r[0]) / 2, w = r[0] - l[0];
  let gr = g.createRadialGradient(cx - w * .12, nk[1] + 22 * s, 2 * s, cx, nk[1] + 14 * s, w * .75);
  gr.addColorStop(0, 'rgba(150,170,210,.16)'); gr.addColorStop(.6, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.55)'); g.fillStyle = gr; g.fill();
  g.strokeStyle = hsl(hue, 80, 62, .55); g.lineWidth = .5 * s; g.beginPath(); g.moveTo(l[0] - 4.5 * s, l[1] + 1 * s);
  g.bezierCurveTo(l[0] - 2 * s, l[1] - 5 * s, l[0] + 6 * s, l[1] - 4.5 * s, nk[0] - 5.5 * s, nk[1] + .5 * s); g.moveTo(nk[0] + 5.5 * s, nk[1] + .5 * s);
  g.bezierCurveTo(r[0] - 6 * s, r[1] - 4.5 * s, r[0] + 2 * s, r[1] - 5 * s, r[0] + 4.5 * s, r[1] + 1 * s); g.stroke();
  // print
  const pc = P(J.neck[0], J.neck[1] - 13, J.neck[2] + 3);
  if (C.long) { g.strokeStyle = hsl(hue, 70, 62, .45); g.lineWidth = .55 * s; for (let k = 0; k < 3; k++) { g.beginPath(); for (let i = 0; i <= 12; i++) { const x = pc[0] + (i - 6) * .9 * s, y = pc[1] + (k - 1) * 1.6 * s + Math.sin(i * .9 + k) * .6 * s; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); } }
  else for (let k = 0; k < 3; k++) { g.strokeStyle = hsl(hue, 70, 60, .38 - k * .09); g.lineWidth = .5 * s; g.beginPath(); g.arc(pc[0], pc[1], (1.6 + k * 1.3) * s, 0, TAU); g.stroke(); }
  // neck, with the jaw's shadow on it
  gr = g.createLinearGradient(0, hd[1], 0, nk[1]); gr.addColorStop(0, C.skin[0]); gr.addColorStop(.5, C.skin[0]); gr.addColorStop(1, C.skin[1]);
  g.fillStyle = gr; g.beginPath(); g.moveTo(nk[0] - (C.neck + .3) * s, nk[1] + 1.5 * s); g.lineTo(hd[0] - C.neck * s, hd[1] + 3 * s); g.lineTo(hd[0] + C.neck * s, hd[1] + 3 * s); g.lineTo(nk[0] + (C.neck + .3) * s, nk[1] + 1.5 * s); g.fill();
  g.strokeStyle = '#2a2b33'; g.lineWidth = .8 * s; g.beginPath(); g.ellipse(nk[0], nk[1] + .6 * s, (C.neck + 1) * s, 1.6 * s, 0, 0, Math.PI); g.stroke();   // collar
  drawHead(hd, hue, C);
  for (const [c, isL] of [[cl, true], [cr, false]]) {                                // headphone cups in front
    const up = isL === !cupSide && pose.lift > .5;
    g.save(); g.translate(c[0], c[1]); g.rotate(up ? pose.roll : isL ? .5 : -.5); g.scale(c[2], c[2]);
    gr = g.createRadialGradient(-.8, -1, .3, 0, 0, 4); gr.addColorStop(0, '#3a3c46'); gr.addColorStop(1, '#0d0e12');
    g.fillStyle = gr; g.beginPath(); g.ellipse(0, 0, 3.2, 4, 0, 0, TAU); g.fill();
    g.strokeStyle = hsl(hue, 80, 62, .5); g.lineWidth = .3; g.beginPath(); g.ellipse(0, 0, 3.2, 4, 0, Math.PI * 1.1, Math.PI * 1.7); g.stroke();
    g.fillStyle = hsl(hue, 85, 62, .9); g.beginPath(); g.arc(0, 0, .45, 0, TAU); g.fill();
    g.restore();
  }
}
// long hair behind the shoulders (girl), swinging a little behind the head's movement
function backHair(C) {
  const [lx, ly] = hairLag, gr = g.createLinearGradient(0, -12, 0, 27);
  gr.addColorStop(0, C.hair); gr.addColorStop(.75, C.hair); gr.addColorStop(1, C.tip);
  g.fillStyle = gr; g.beginPath(); g.moveTo(-10.6, -5);
  g.bezierCurveTo(-11, -15, 11, -15, 10.6, -5); g.bezierCurveTo(12, 6, 12.5 + lx, 15, 12 + lx, 24 + ly);
  g.quadraticCurveTo(lx, 29 + ly, -12 + lx, 24 + ly); g.bezierCurveTo(-12.5 + lx, 15, -12, 6, -10.6, -5); g.fill();
}
const headPath = (rx, ry) => { g.beginPath(); g.moveTo(0, -ry); g.bezierCurveTo(rx * 1.12, -ry, rx * 1.08, ry * .2, rx * .78, ry * .62); g.quadraticCurveTo(rx * .45, ry * 1.02, 0, ry * 1.02);
  g.quadraticCurveTo(-rx * .45, ry * 1.02, -rx * .78, ry * .62); g.bezierCurveTo(-rx * 1.08, ry * .2, -rx * 1.12, -ry, 0, -ry); g.closePath(); };
function drawHead(hd, hue, C) {
  const s = hd[2], [rx, ry] = C.head, k = pose.yaw * 3;
  g.save(); g.translate(hd[0], hd[1]); g.rotate(pose.roll); g.scale(s, s);
  for (const sd of [-1, 1]) {                                                               // ears (and small hoops)
    const e = hp(sd * (rx + .1), .3, -.5);
    g.fillStyle = C.skin[0]; g.beginPath(); g.ellipse(e[0], e[1], 1.4, 2.5, 0, 0, TAU); g.fill();
    if (C.long) { g.strokeStyle = '#d9b25a'; g.lineWidth = .3; g.beginPath(); g.arc(e[0] + sd * .2, e[1] + 2.6, .8, 0, TAU); g.stroke(); }
  }
  headPath(rx, ry);
  let gr = g.createRadialGradient(-2 + k, 3.5, 1, k * .5, 1, ry * 1.25);                      // key light from the gear, low and in front
  gr.addColorStop(0, C.skin[2]); gr.addColorStop(.55, C.skin[1]); gr.addColorStop(1, C.skin[0]); g.fillStyle = gr; g.fill();
  g.fillStyle = 'rgba(30,14,10,.22)'; g.beginPath(); g.ellipse(k * .6, 7.5, rx * .78, 3.2, 0, 0, Math.PI); g.fill();   // under the jaw
  // hair cap: everything above the hairline, turning with the head
  g.save(); headPath(rx + .5, ry + .6); g.clip(); g.beginPath();
  for (let i = 0; i <= 16; i++) { const th = (-115 + 230 * i / 16) * DEG, p = hp(rx * Math.sin(th), (C.long ? 4.6 : 5.6) + (C.long ? 1.4 : .3) * Math.abs(Math.sin(th)), 9.4 * Math.cos(th)); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); }
  g.lineTo(14, -20); g.lineTo(-14, -20); g.closePath(); g.fillStyle = C.hair; g.fill(); g.restore();
  const qf = (C.long ? [[-9, 2, 2], [-9.6, 8, 1], [-7, 12.2, 2], [-2.5, 13.6, 3], [3, 13.6, 3], [7.6, 12, 2], [9.5, 8, 1], [9, 2, 2]]
    : [[-9.2, 3, 2], [-9.7, 8.5, 1], [-7.4, 12.8, 2], [-3, 14.6, 3.5], [2.5, 15.6, 4.5], [7.8, 14.2, 3], [10, 9.5, 1.5], [9.3, 3, 2]]).map(p => hp(...p));
  g.beginPath(); g.moveTo(qf[0][0], qf[0][1]);
  for (let i = 1; i < qf.length - 1; i++) g.quadraticCurveTo(qf[i][0], qf[i][1], (qf[i][0] + qf[i + 1][0]) / 2, (qf[i][1] + qf[i + 1][1]) / 2);
  g.lineTo(qf.at(-1)[0], qf.at(-1)[1]); g.closePath(); g.fillStyle = C.hair; g.fill();
  if (C.long) { g.strokeStyle = 'rgba(150,110,80,.3)'; g.lineWidth = .45;                  // strands
    for (let i = 0; i < 4; i++) { const a = hp(-7 + i * 3.6, 10, 3), b = hp(-3 + i * 3.4, 13.5 - i * i * .25, 4); g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo((a[0] + b[0]) / 2, b[1] - 1, b[0] + 1.5, b[1] + .6); g.stroke(); } }
  g.strokeStyle = hsl(hue, 80, 66, .55); g.lineWidth = .55; g.beginPath(); g.moveTo(qf[1][0] - .3, qf[1][1]);
  for (let i = 2; i < qf.length - 2; i++) g.quadraticCurveTo(qf[i][0], qf[i][1] - .3, (qf[i][0] + qf[i + 1][0]) / 2, (qf[i][1] + qf[i + 1][1]) / 2 - .3); g.stroke();
  // face (only when it faces us)
  if (hp(0, 0, 9)[2] > 2) {
    for (const sd of [-1, 1]) {
      const e = hp(sd * 3.2, 1.4, 8.3), b = hp(sd * 3.4, 3.7 + pose.brow * .9, 8.6), bi = hp(sd * 1.5, 3.3 + pose.brow * .5 - (pose.brow < 0 ? .5 : 0), 8.9), open = clamp(1 - pose.lid);
      g.fillStyle = 'rgba(40,20,14,.25)'; g.beginPath(); g.ellipse(e[0], e[1] - .3, 1.9, 1.3, 0, 0, TAU); g.fill();         // eye socket
      g.fillStyle = '#c4b5a8'; g.beginPath(); g.ellipse(e[0], e[1], 1.05, .46 * open + .04, 0, 0, TAU); g.fill();
      if (open > .2) { g.fillStyle = '#1d120d'; g.beginPath(); g.arc(e[0] + pose.gx * .35, e[1] + .08 + pose.gy * .2 * open, .44 * Math.min(1, open * 1.4), 0, TAU); g.fill(); }
      g.strokeStyle = '#24140f'; g.lineWidth = C.long ? .55 : .42; g.beginPath(); g.ellipse(e[0], e[1] + .05, 1.2, .5 * open + .05, 0, Math.PI * 1.02, Math.PI * 1.98); g.stroke();
      if (C.long) { g.beginPath(); g.moveTo(e[0] + sd * 1.3, e[1] - .2); g.lineTo(e[0] + sd * 1.9, e[1] - .7); g.stroke(); }    // a small wing of liner
      g.strokeStyle = C.hair; g.lineWidth = C.long ? .5 : .8; g.lineCap = 'round'; g.beginPath(); g.moveTo(bi[0], bi[1]); g.quadraticCurveTo((bi[0] + b[0]) / 2, b[1] - .45, b[0] + sd * 1.2, b[1] + .2); g.stroke();
    }
    const n = hp(0, -1.6, 9.8), m = hp(0, -5.3, 8.6);
    g.fillStyle = 'rgba(50,28,20,.45)'; g.beginPath(); g.ellipse(n[0] + .3, n[1] + .4, 1.15, .5, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,225,205,.22)'; g.beginPath(); g.ellipse(n[0] - .3, n[1] - 1.3, .4, 1.1, 0, 0, TAU); g.fill();
    if (pose.open > .05) { g.fillStyle = '#2a1410'; g.beginPath(); g.ellipse(m[0], m[1] + .2, 1.5 + pose.smile * .4, .4 + 1.6 * pose.open, 0, 0, TAU); g.fill(); }
    g.strokeStyle = C.long ? '#6e3434' : '#4a2a22'; g.lineWidth = C.long ? .75 : .55;
    g.beginPath(); g.moveTo(m[0] - 2, m[1] - pose.smile * .5); g.quadraticCurveTo(m[0], m[1] + pose.smile * 1.4, m[0] + 2, m[1] - pose.smile * .5); g.stroke();
    if (!C.long) { g.fillStyle = 'rgba(25,14,10,.08)'; g.beginPath(); g.ellipse(m[0], m[1] + 2.4, 3.8, 2.1, 0, 0, TAU); g.fill(); }   // stubble
  }
  if (C.long) {                                                                             // fringe and the strands in front of the shoulders
    const [lx, ly] = hairLag, f0 = hp(-8.6, 6, 6), f1 = hp(-1, 11, 7.5), f2 = hp(6.5, 4.4, 7.4), f3 = hp(8.8, 1, 5);
    g.fillStyle = C.hair; g.beginPath(); g.moveTo(f0[0], f0[1]); g.quadraticCurveTo(f1[0], f1[1] - 2, f3[0], f3[1]); g.quadraticCurveTo(f2[0], f2[1] - .5, f1[0] - 1, f1[1] + 1.5); g.closePath(); g.fill();
    for (const sd of [-1, 1]) {
      const t = hp(sd * (rx - .4), 3, 2);
      const gr2 = g.createLinearGradient(0, t[1], 0, 25); gr2.addColorStop(0, C.hair); gr2.addColorStop(.7, C.hair); gr2.addColorStop(1, C.tip); g.fillStyle = gr2;
      g.beginPath(); g.moveTo(t[0] - sd * 1.6, t[1]); g.bezierCurveTo(t[0] + sd * .5, 8, t[0] + sd * 2.5 + lx, 16, t[0] + sd * 3 + lx, 25 + ly);
      g.quadraticCurveTo(t[0] + sd * 4.2 + lx, 18, t[0] + sd * 2.2, t[1] - 1); g.closePath(); g.fill();
    }
  }
  g.restore();
}

// ---- hands and arms ----
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const lerp3 = (a, b, k) => a.map((v, n) => v + (b[n] - v) * k), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(a[0], a[1], a[2]);
let UPPER = 32.5, FORE = 25.5, HAND = 18.9;   // cm, from the DJ's height each frame (booth-motion 5.1: .186 H, .146 H, .108 H)
// joint limits (booth-motion 5.2): elbow interior angle >= 35 deg, hand within 22 deg of the forearm's line (under 35 as the camera sees it, E4), wrist at most
// 10 cm behind the shoulder, head yaw +-35 deg aimed (+-70 at most), pitch 45 deg down to 30 up, roll +-40
const LIM = { elbow: 35 * DEG, wrist: 22 * DEG, yaw: 35 * DEG, yawMax: 70 * DEG, down: 45 * DEG, up: 30 * DEG, roll: 40 * DEG };
// the hand's frame: X along it, Y to the thumb, Z out of its back; and the wrist that puts its touching point (off, in that frame) at cp
const frameOf = (dir, back, side) => { const X = nrm(dir); let Z = sub(back, mul(X, dot(back, X))); if (len(Z) < .1) Z = cross(X, [side, 0, 0]); Z = nrm(Z); return [X, mul(cross(Z, X), -side), Z]; };
const place = (F, off) => { const k = HAND / 18.9; return add(add(mul(F[0], off[0] * k), mul(F[1], off[1] * k)), mul(F[2], off[2] * k)); };
const turnTo = (F, a, b) => { const c = add(a = nrm(a), b = nrm(b)), k = 1 / Math.max(1 + dot(a, b), 1e-3); return F.map(v => add(sub(v, mul(c, dot(c, v) * k)), mul(b, 2 * dot(a, v)))); };   // F, by the least turn that takes a to b
// The arm for a hand whose touching point is at cp: the hand turns about that point until the wrist is where an arm can put it (no
// nearer the shoulder than a fully bent elbow, no farther than a straight one; over the gear, 3 cm above its fingertips) and bends
// at most LIM.wrist; the fingertip stays. The elbow hangs out to the side, and swings forward when the arm folds up to the head.
function armTo(h, sh, dt) {
  let F = frameOf(h.dir, h.back, h.side);
  const out = W => { const up = smooth(sh[1] - 4, sh[1] + 12, W[1]), fold = up * smooth(32, 20, len(sub(W, sh))); return [h.side * lerp(.9, 1, up), lerp(-.45, -.3, up), lerp(-.2, .2, up) + .6 * fold]; };   // where the elbow points for a wrist at W; blended, so it never flips
  const bend = W => { [h.el, h.wrIK] = ik(sh, W, h.e ? sub(h.e, sh) : out(W)); };
  const lo = Math.sqrt(UPPER * UPPER + FORE * FORE - 2 * UPPER * FORE * Math.cos(LIM.elbow)) + .01, hi = UPPER + FORE - .05, toS = sub(sh, h.tip), D = len(toS), n = mul(toS, 1 / (D || 1));
  for (let i = 0; i < 12; i++) {
    let w = mul(place(F, h.off), -1); const r = len(w), L = len(sub(w, toS)), to = clamp(L, lo, hi);       // the wrist, from the touching point
    if (to !== L) { const x = clamp((D * D + r * r - to * to) / (2 * D), -r, r), side = sub(w, mul(n, dot(w, n))), w2 = add(mul(n, x), mul(side, Math.sqrt(r * r - x * x) / (len(side) || 1))); F = turnTo(F, w, w2); w = w2; }
    const low = 3 - 30 * smooth(14, 24, h.tip[1]);
    if (w[1] < low) { const k = Math.sqrt(Math.max(0, r * r - low * low) / (w[0] * w[0] + w[2] * w[2] || 1)), w2 = [w[0] * k, low, w[2] * k]; F = turnTo(F, w, w2); w = w2; }
    bend(add(h.tip, w));
    const fa = nrm(sub(h.wrIK, h.el)), side = sub(F[0], mul(fa, dot(fa, F[0])));
    if (i === 11 || Math.acos(clamp(dot(fa, F[0]), -1, 1)) <= LIM.wrist + .01 || len(side) < .05) break;
    F = turnTo(F, F[0], add(mul(fa, Math.cos(LIM.wrist)), mul(nrm(side), Math.sin(LIM.wrist))));
  }
  // From one frame to the next that can settle on quite another turn of the hand, or way out for the elbow. Both go there as an arm
  // would (follow()): the wrist about the fingertip, which stays, and the elbow about the line from shoulder to wrist.
  const w = mul(place(F, h.off), -1); h.w ||= w; h.wv ||= [0, 0, 0]; h.ev ||= [0, 0, 0]; if (dt > 0) follow(h.w, h.wv, w, 26, dt);
  F = turnTo(F, w, h.w); const W = add(h.tip, mul(nrm(h.w), len(w))), to = ik(sh, W, out(W))[0]; h.e ||= to; if (dt > 0) follow(h.e, h.ev, to, 20, dt); bend(W);
  h.frame = F.flat(); h.end = add(h.wrIK, mul(F[0], HAND)); h.cp = add(h.wrIK, place(F, h.off));   // where the touching fingertip really is, for the trace
}
// the hand's direction on a control: turned with a knob, but 30 degrees at most (the fingers do the rest, or regrip)
const dirOn = c => { const tw = clamp(-(c.ang || 0) * .35, -.52, .52), [x, y, z] = nrm(c.dir), cw = Math.cos(tw), sw = Math.sin(tw); return [x * cw + z * sw, y, -x * sw + z * cw]; };
function ik(S, W, pole) {
  const d = sub(W, S), L = Math.min(len(d), UPPER + FORE - .01), n = mul(d, 1 / (len(d) || 1));
  const x = (UPPER * UPPER - FORE * FORE + L * L) / (2 * L), h = Math.sqrt(Math.max(0, UPPER * UPPER - x * x));
  let pp = sub(pole, mul(n, dot(pole, n))); pp = mul(pp, 1 / (len(pp) || 1));
  return [add(S, add(mul(n, x), mul(pp, h))), add(S, mul(n, L))];
}
// the browse knob's turn while a record is picked: there and back, once
const browseAt = m => { const a = clamp(-m.at / m.dur); return 1.1 * Math.sin(Math.PI * a) * Math.sin(TAU * a); };
const FING = {                                          // finger capsules in hand space: x along the hand (cm), y towards the thumb
  flat: [[5.4, -2.4, 8.4, -2.9], [5.6, -.8, 8.9, -.9], [5.6, .8, 9.1, .9], [5.4, 2.3, 8.6, 2.6], [2.4, 3.3, 5, 4.6]],
  push: [[5.2, -2.2, 6.3, -2.3], [5.4, -.7, 6.6, -.7], [5.4, .8, 6.6, .8], [5.3, 2, 8.6, 1.8], [2.6, 3, 5, 3.2]],
  fist: [[5, -2, 5.8, -2.1], [5.2, -.7, 6, -.7], [5.2, .7, 6, .7], [5, 2, 5.8, 2.1], [3, 2.8, 5.4, 1.2]],
  open: [[5.3, -2.6, 8.6, -4.4], [5.6, -.9, 9.3, -1.6], [5.6, .8, 9.4, 1.1], [5.3, 2.4, 8.6, 3.6], [2.6, 3.4, 4.6, 6]],
};
function drawHand(h, wr, tp) {                           // the 2D hand is drawn 8.5 units long, scaled up to HAND
  const dx = tp[0] - wr[0], dy = tp[1] - wr[1], s = (wr[2] + tp[2]) / 2 * HAND / 8.5, ex = [dx / 8.5, dy / 8.5], l = Math.hypot(dx, dy) || 1;
  const ey = [-dy / l * s * -h.side, dx / l * s * -h.side];        // thumb towards the body's centre
  const at = (x, y) => [wr[0] + ex[0] * x + ey[0] * y, wr[1] + ex[1] * x + ey[1] * y];
  const skin = SKIN[1], edge = '#3d251c';
  const seg = (a, b, w) => { g.lineCap = 'round'; line(a, b, edge, (w + .5) * s); line(a, b, skin, w * s); };
  let fingers = FING[h.pose] || FING.flat;
  if (h.pose === 'grip') {                               // fingers around the knob, turned with it
    const c = at(HAND, 0), r = 1.9 * s, tw = h.grip * .8;
    fingers = null;
    const pts = [-.9, -.3, .3, 2.6].map((a, i) => [c[0] + Math.cos(Math.atan2(ex[1], ex[0]) + a + tw) * r, c[1] + Math.sin(Math.atan2(ex[1], ex[0]) + a + tw) * r * .8]);
    for (let i = 0; i < 3; i++) seg(at(5.4, (i - 1) * 1.6), pts[i], 1.5);
    seg(at(3, 3), pts[3], 1.6);
  }
  g.fillStyle = skin; g.strokeStyle = edge; g.lineWidth = .35 * s;
  const pc = at(3.2, 0); g.beginPath(); g.ellipse(pc[0], pc[1], 3.4 * Math.max(.45, Math.hypot(...ex)), 3.6 * s, Math.atan2(ex[1], ex[0]), 0, TAU); g.fill(); g.stroke();
  if (fingers) for (const f of fingers) seg(at(f[0], f[1]), at(f[2], f[3]), f === fingers[4] ? 1.7 : 1.45);
  const k = at(5.1, 0); g.fillStyle = 'rgba(255,225,205,.18)'; g.beginPath(); g.ellipse(k[0], k[1], 1.4 * s, 2.6 * s, Math.atan2(ex[1], ex[0]), 0, TAU); g.fill();
}

// where a real move's control is (world cm), how the hand meets it (direction, pose) and its size along the approach (w)
const W3 = ([x, y, z]) => [-x, y, -14.5 - z];             // gear space -> world (D1)
// the headphones: the cup on the cued deck's side goes to the ear (side 0 = world left, the DJ's right, deck 2), held by that hand
let cupSide = 0, cups = [-1, 1].map(s => [[s * 8, 41, -45], nrm([s * .45, .55, .7])]);   // each cup's centre and the way its outer face looks, last frame
// the hand on the cup: the fingers' first bones across its outer face and their tips curled over the far rim; at the ear they point up and back, round the neck up and in
const onCup = () => { const [c, a] = cups[cupSide], l = pose.lift, u = [lerp(cupSide ? -.6 : .6, 0, l), lerp(.8, .5, l), lerp(-.3, -.85, l)]; return [add(c, mul(a, 1.6)), nrm(sub(u, mul(a, dot(a, u)))), a]; };
function control(S, m) {
  if (m.deck > 1) { const n = m.deck & 1, x = UNITX[n];   // decks 3 and 4
    return m.what === 'level' ? { tip: W3([x + LEVX, UY + 2.3, lerp(LEVZ[0], LEVZ[1], clamp(+S.layers?.[n]?.level || 0))]), dir: [0, -.45, .9], pose: 'push', w: 1.5 } : { tip: W3([x + PADX[0], UY + 1.8, PADZ]), dir: [0, -.6, .8], pose: 'point', press: true, w: 3 }; }
  const i = m.deck ? 1 : 0, d = S.decks[i], cx = CDJX[i], sx = STRIP[i], w = m.what;
  const knob = (x, z, ang, y = MY) => ({ tip: W3([x, y + 1.3, z]), dir: [-.08 * (i ? -1 : 1), -.36, .93], pose: 'grip', ang, w: 3.5 });   // the pinch meets the cap's side
  const btn = (x, z, y, w) => ({ tip: W3([x, y + 1.4, z]), dir: [0, -.6, .8], pose: 'point', press: true, w });                            // the fingertip's centre, .9 cm over the top
  const slide = (x, y, z, w) => ({ tip: W3([x, y, z]), dir: [0, -.45, .9], pose: 'push', w });
  if (w === 'fader') return slide(sx, MY + 2.3, lerp(FADZ[0], FADZ[1], d.fader), 1.5);
  if (w === 'xf') return slide(lerp(-7, 7, S.xfade) * .86, MY + 2.3, XFZ, 1.6);
  if (w === 'tempo') return slide(cx + 13.6, CY + 2.2, 3.5 + clamp((d.pitch - 1) / tempoRange(d.pitch), -1, 1) * 9.5, 1.4);
  if (/^eq[012]$/.test(w)) return knob(sx, ROWZ[w], eqAngle(d.eq[+w[2]]));
  if (w === 'filter') return knob(sx, ROWZ.filter, d.filter * 135 * DEG);
  if (w === 'trim') return knob(sx, ROWZ.trim, trimAngle(d.trim));
  if (w === 'load' || w === 'browse') return knob(cx + 13.4, -12, browseAt(m), CY);
  if (w === 'echo') return btn(ECHO[0], ECHO[1], MY, 2.2);
  if (w === 'pfl' || w === 'cue' && m.phase == null) return btn(sx, ROWZ.cue, MY, 2.3);   // 'cue' is the mixer's CUE until B's moves rename it 'pfl'
  if (w === 'cue') return btn(cx - 12.5, 9, CY, 3.4);     // the CDJ's CUE
  if (w === 'play') return btn(cx - 12.5, 13, CY, 3.4);
  if (w === 'sync') return btn(cx + 13.6, -9.5, CY, 1.8);
  if (w === 'loop' || w === 'jump') return btn(cx - 10.5, -12, CY, 1.8);
  if (w === 'hotcue') return btn(cx - 4, -14.5, CY, 2);
  if (w === 'phones') { const [tip, dir, back] = onCup(); return { tip, dir, back, pose: 'cup', w: 6 }; }
  const a = jogAngle(d) + 2.3;                            // 'jog': palm on the platter's edge, riding it
  return { tip: W3([cx - 1 + Math.cos(a) * 8.5, CY + 2.6, 1.5 + Math.sin(a) * 8.5]), dir: [0, -.5, .85], pose: 'flat', w: 20 };
}
const jogAngle = d => (d.pos / 1.8) * TAU;               // 33 1/3 rpm: one turn per 1.8 s of track time

// ---- the decks ----
// Each player has a second screen on its front, for the crowd (the DJ's own one is tilted the other way): 42 cm wide, leaning back,
// drawn in 420 x 140 units. Only what reads from the floor: the record, its BPM, the time left and the waveforms.
function crowdScreen(S, i, master) {
  const cx = CDJX[i], q = (u, v) => P(cx - u, .4 + 13.4 * v, -35 + 5.2 * v), c = q(0, .5), r = q(20, .5), t = q(0, .95), b = q(0, .05);   // u: cm to the crowd's right, v: 0 at the bottom, 1 at the top
  fill([q(-21, 1), q(21, 1), P(cx - 21, 13.8, -28.6), P(cx + 21, 13.8, -28.6)], '#23252d');
  fill([q(-21, 1), q(21, 1), q(21, 0), q(-21, 0)], '#0c0d12', hsl(i ? 330 : 205, 60, 45, .5), 1.2);
  const ax = (r[0] - c[0]) / 210, ay = (r[1] - c[1]) / 210, bx = (b[0] - t[0]) / 140, by = (b[1] - t[1]) / 140;      // the edges narrow by 2% towards the top: the margin hides it
  g.setTransform(ax, ay, bx, by, c[0] - 210 * ax - 70 * bx, c[1] - 210 * ay - 70 * by);
  const d = S.decks[i], col = DECK[i], loading = d.loading < 1, has = !!d.title && !loading, cut = has ? d.title.indexOf(' - ') : -1;   // while a record loads, the one before it is gone; a real record is "Artist - Title"
  g.fillStyle = '#05070b'; g.fillRect(0, 0, 420, 140);
  const txt = (s, x, y, size, color, align = 'left', w = 600) => { g.font = `${w} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y); return g.measureText(s).width; };
  const fit = (s, w, font) => { g.font = font; while (s.length > 3 && g.measureText(s).width > w) s = s.slice(0, -2) + '…'; return s; };
  g.fillStyle = col; g.fillRect(6, 6, 36, 36); txt(String(i + 1), 24, 25, 26, '#05070b', 'center', 800);
  txt(fit(has ? d.title.slice(cut < 0 ? 0 : cut + 3) : loading ? 'Loading' : 'No track', 215, `700 25px ${FONT}`), 50, 17, 25, has ? '#f2f4f8' : loading ? '#b7bdc9' : '#666b77', 'left', 700);
  const tag = d.cue ? ['CUE', '#ff9d2e'] : master && has ? ['MASTER', '#ffb14a'] : d.sync && has ? ['SYNC', '#8fd0ff'] : null, gw = txt(fit(has && (cut > 0 ? d.title.slice(0, cut) : d.genre) || '', 150, `500 14px ${FONT}`), 50, 36, 14, '#a3aab9', 'left', 500);
  if (tag) txt(tag[0], 50 + (gw ? gw + 10 : 0), 36.5, 13, tag[1], 'left', 800);
  const bpm = d.bpm || 125, spb = 60 / bpm, rate = d.rate || 1, left = Math.max(0, (d.dur || 0) - (d.pos || 0)), hasT = has && d.dur > 0 && d.peaks && d.peaks.length;
  txt(has ? (bpm * rate).toFixed(1) : '--.-', 414, 18, 29, has ? '#f2f4f8' : '#666b77', 'right', 700);
  txt(has ? `−${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}  BPM` : 'BPM', 414, 37, 13, '#a3aab9', 'right', 700);
  // zoomed waveform with a beat grid, scrolling at the real rate. The grid starts at the record's first downbeat, not at the start of its file
  const at = (d.pos - d.first) / spb;
  const pk = t => d.peaks[clamp(Math.floor(t / d.dur * d.peaks.length), 0, d.peaks.length - 1)];
  g.fillStyle = '#0b0f16'; g.fillRect(5, 48, 410, 58);
  if (loading) { g.fillStyle = '#1b2230'; g.fillRect(60, 74, 300, 6); g.fillStyle = col; g.fillRect(60, 74, 300 * clamp(d.loading), 6); }
  if (hasT) for (let k = 0; k < 136; k++) {
    const t = d.pos + (k - 68) / 136 * 8 * spb, bp = (t - d.first) / spb, hh = t < 0 || t > d.dur ? 0 : 27 * pk(t) * (.32 + .68 * Math.exp(-(((bp % 1) + 1) % 1) * 5)) * (.85 + .15 * Math.sin(bp * 9.1)), x = 6 + k * 3;
    g.fillStyle = k < 68 ? '#2a5a8a' : col; g.fillRect(x, 77 - hh, 2.4, hh * 2);
    g.fillStyle = 'rgba(255,255,255,.75)'; g.fillRect(x, 77 - hh * .35, 2.4, hh * .7);
  }
  if (has) for (let k = Math.ceil(at - 4); k <= at + 4; k++) { const x = 210 + (k - at) / 8 * 408; if (x > 6 && x < 414) { g.fillStyle = k % 4 ? 'rgba(255,255,255,.18)' : 'rgba(255,80,80,.6)'; g.fillRect(x, 48, k % 4 ? 1.2 : 2, 58); } }
  if (has) { g.fillStyle = '#ff3b3b'; g.fillRect(208.8, 46, 2.4, 62); }
  // the whole record, with the playhead
  if (hasT) {
    let wp = wavePaths.get(d.peaks);
    if (!wp) { wp = new Path2D(); const n = 136; for (let k = 0; k < n; k++) { const v = d.peaks[Math.floor(k / n * d.peaks.length)] * 12; wp.rect(6 + k * 3, 123 - v, 2.3, v * 2); } wavePaths.set(d.peaks, wp); }
    const ph = clamp(d.pos / d.dur);
    g.fillStyle = col; g.fill(wp); g.fillStyle = 'rgba(5,7,11,.6)'; g.fillRect(5, 110, 409 * ph, 27); g.fillStyle = '#fff'; g.fillRect(5 + 409 * ph, 110, 2.2, 27);
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}
function drawCDJ(S, i, master) {
  const d = S.decks[i], cx = CDJX[i], col = DECK[i], has = !!d.title && !(d.loading < 1);
  // browse knob, beat jump and hot cue buttons (lit for a moment when pressed)
  const pick = S.moves.find(m => m.deck === i && (m.what === 'load' || m.what === 'browse') && m.at < 0 && m.at > -m.dur);
  knob(cx + 13.4, -12, CY, pick ? browseAt(pick) : 0, 1.3, '#30333c');
  const hit = (...w) => S.moves.some(m => m.deck === i && w.includes(m.what) && m.at < 0 && m.at > -m.dur - .3) ? 1 : 0, jump = hit('loop', 'jump');
  button(cx - 12, -12, CY, .9, jump, 'hsla(35,95%,58%,A)'); button(cx - 9, -12, CY, .9, jump, 'hsla(35,95%,58%,A)'); button(cx - 4, -14.5, CY, .9, hit('hotcue'), 'hsla(300,90%,62%,A)');
  // jog wheel: lit ring (level), platter with notches turning at the real speed, centre display
  const jx = cx - 1, jz = 1.5, ang = jogAngle(d);
  g.lineWidth = Math.max(1.5, .55 * P(jx, CY, jz)[2]);
  g.strokeStyle = hsl(i ? 330 : 205, 90, 60, .25 + .7 * d.level); path(ring(jx, CY + .15, jz, 11.1, 48)); g.stroke();
  const pg0 = P(jx, CY + 1.6, jz - 10), pg1 = P(jx, CY + 1.6, jz + 10);
  const side = g.createLinearGradient(P(jx - 10, 0, jz)[0], 0, P(jx + 10, 0, jz)[0], 0); side.addColorStop(0, '#0d0e12'); side.addColorStop(.7, '#4a4e5a'); side.addColorStop(1, '#16171c');
  const top = g.createLinearGradient(0, pg0[1], 0, pg1[1]); top.addColorStop(0, '#2a2d35'); top.addColorStop(.45, '#4d515d'); top.addColorStop(.55, '#2d3038'); top.addColorStop(1, '#1d1f25');
  cyl(jx, jz, CY + .2, CY + 1.6, 10, side, top, 32);
  for (let k = 0; k < 24; k++) { const a2 = ang + k * TAU / 24, p0 = P(jx + Math.cos(a2) * 8.6, CY + 1.62, jz + Math.sin(a2) * 8.6), p1 = P(jx + Math.cos(a2) * 9.6, CY + 1.62, jz + Math.sin(a2) * 9.6); line(p0, p1, 'rgba(10,10,14,.8)', Math.max(1, .25 * p0[2])); }
  fill(ring(jx, CY + 1.64, jz, 7.6, 40), null, 'rgba(255,255,255,.08)', 1);
  fill(ring(jx, CY + 1.65, jz, 4.2, 32), '#06080c', '#30333d', 1);
  const pr = has ? clamp((d.pos || 0) / (d.dur || 1)) : 0;
  g.strokeStyle = col; g.lineWidth = Math.max(1.2, .35 * pg0[2]); polyline(ring(jx, CY + 1.66, jz, 3.6, 30, -Math.PI / 2, -Math.PI / 2 + TAU * pr));
  const m0 = P(jx + Math.cos(ang) * 1.2, CY + 1.66, jz + Math.sin(ang) * 1.2), m1 = P(jx + Math.cos(ang) * 3.1, CY + 1.66, jz + Math.sin(ang) * 3.1);
  g.lineCap = 'round'; line(m0, m1, d.playing || d.preview ? '#ffffff' : '#9aa0ad', Math.max(1.5, .45 * m0[2]));
  // tempo fader cap at the physical pitch (the screen shows the synced BPM), SYNC, and the MASTER lamp
  const r = tempoRange(d.pitch), tz = 3.5 + clamp((d.pitch - 1) / r, -1, 1) * 9.5;
  box(cx + 12.4, cx + 14.8, CY, CY + 1.3, tz - .7, tz + .7, '#b9bdc8', '#6f7480', '#8a8f9b'); line(P(cx + 12.5, CY + 1.31, tz), P(cx + 14.7, CY + 1.31, tz), '#2a2c34', 1.2);
  button(cx + 13.6, -9.5, CY, .75, d.sync ? 1 : 0, 'hsla(200,95%,62%,A)'); button(cx + 10.9, -9.5, CY, .4, master ? 1 : 0, 'hsla(35,95%,58%,A)');
  // cue (amber while paused at the cue, full while held to check it) and play (green while it plays, blinking while paused)
  const blink = d.playing || d.preview ? 1 : (Math.sin(T * TAU) > 0 ? .7 : .15);
  button(cx - 12.5, 9, CY, 1.7, d.preview ? 1 : !has ? 0 : d.playing ? .15 : .55, 'hsla(35,95%,58%,A)', 'CUE');
  button(cx - 12.5, 13, CY, 1.7, has ? blink : 0, 'hsla(140,85%,55%,A)'); { const at = (dx, dz) => P(cx - 12.5 + dx, CY + .55, 13 + dz); fill([at(-.5, -.75), at(.8, 0), at(-.5, .75)], has && blink > .5 ? '#101114' : '#9aa0ad'); }
  crowdScreen(S, i, master);
}

// Deck 3 or 4, d: { playing, armed, level, pos, word } or null. The lit pad is the quarter of the clip now playing, the ring how far it has
// come, the fader its true level; the screen says it again for the room. Every light takes 0.4 s to come or go, and the ring's old lap is wiped, not switched off.
function drawUnit(S, i, dt) {
  const d = S.layers[i] || {}, u = units[i], cx = UNITX[i], col = UNIT[i], step = dt / .4, to = (v, x) => v + clamp(x - v, -step, step), on = !!d.playing, pos = clamp(+d.pos || 0), level = clamp(+d.level || 0);
  if (on) { if (u.lit > .5 && pos < u.pos - .5) u.tail = 0; u.pos = pos; u.word = d.word || ''; }
  u.lit = to(u.lit, on ? 1 : 0); u.tail = Math.min(1, u.tail + dt / .6);
  const lap = (at, w) => {                                // the ring: at(angle) gives its points; what is left of the last lap goes first
    g.lineCap = 'butt'; g.strokeStyle = col; g.lineWidth = w; g.globalAlpha = .26; polyline(at(0, 1)); if (u.lit < .01) return void (g.globalAlpha = 1);
    g.globalAlpha = u.lit * (.45 + .55 * level); if (u.tail < 1) polyline(at(Math.max(u.tail, u.pos), 1)); polyline(at(0, Math.max(u.pos, .004))); g.globalAlpha = 1; };
  PADX.forEach((x, k) => {
    const a = u.pads[k] = to(u.pads[k], on && Math.min(3, Math.floor(pos * 4)) === k ? 1 : d.armed && k === 0 ? .55 : .2), y = UY + .92;
    g.globalAlpha = a; fill([P(cx + x - 1.5, y, PADZ - 1.5), P(cx + x + 1.5, y, PADZ - 1.5), P(cx + x + 1.5, y, PADZ + 1.5), P(cx + x - 1.5, y, PADZ + 1.5)], col); g.globalAlpha = 1;
  });
  lap((a, b) => ring(cx - 2.6, UY + .84, 1.6, 3.8, 40, TAU * (a - .25), TAU * (b - .25)), .9 * P(cx, UY, 1.6)[2]);
  const lx = cx + LEVX, fz = lerp(LEVZ[0], LEVZ[1], level);
  box(lx - 1.4, lx + 1.4, UY, UY + 1.3, fz - .75, fz + .75, '#c9ccd5', '#777c88', '#9196a2'); line(P(lx - 1.3, UY + 1.31, fz), P(lx + 1.3, UY + 1.31, fz), '#24262d', 1.4);
  // the screen in the row of the big ones, 11.6 cm wide, drawn in 116 x 140 units
  const sx = i ? 22.3 : -22.3, q = (a, v) => P(sx - a, .4 + 13.4 * v, -35 + 5.2 * v), c = q(0, .5), r = q(5.8, .5), t = q(0, 1), b = q(0, 0), ax = (r[0] - c[0]) / 58, ay = (r[1] - c[1]) / 58, bx = (b[0] - t[0]) / 140, by = (b[1] - t[1]) / 140;
  fill([q(-5.8, 1), q(5.8, 1), P(sx - 5.8, 13.8, -28.6), P(sx + 5.8, 13.8, -28.6)], '#23252d');
  fill([q(-5.8, 1), q(5.8, 1), q(5.8, 0), q(-5.8, 0)], '#05070b', col + '66', 1.2);
  const words = 2 * Math.hypot(r[0] - c[0], r[1] - c[1]) >= 36 * (S.dpr || 1), my = words ? 54 : 70, R = words ? 38 : 45;
  g.setTransform(ax, ay, bx, by, c[0] - 58 * ax - 70 * bx, c[1] - 58 * ay - 70 * by);
  lap((a, b) => { const o = [], n = Math.max(2, Math.ceil(48 * (b - a))); for (let k = 0; k <= n; k++) { const s = TAU * (a + (b - a) * k / n); o.push([58 + R * Math.sin(s), my - R * Math.cos(s)]); } return o; }, 9);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = col; g.globalAlpha = lerp(.6, 1, u.lit); g.font = `800 ${words ? 46 : 58}px ${FONT}`; g.fillText(String(i + 3), 58, my + 3);
  if (words) { g.globalAlpha = u.lit > .5 ? 2 * u.lit - 1 : .55 - 1.1 * u.lit; g.fillStyle = u.lit > .5 ? '#f2f4f8' : '#a3aab9'; g.font = `700 ${u.lit > .5 ? 29 : 24}px ${FONT}`; g.fillText(u.lit > .5 ? u.word : 'Ready', 58, 119, 106); }
  g.globalAlpha = 1; g.setTransform(1, 0, 0, 1, 0, 0);
}

function drawMixer(S) {
  for (let i = 0; i < 2; i++) {
    const d = S.decks[i], x = STRIP[i], arc = DECK[i];
    knob(x, ROWZ.trim, MY, trimAngle(d.trim), 1.55);
    knob(x, ROWZ.eq2, MY, eqAngle(d.eq[2]), 1.75, '#2b2e37', arc);
    knob(x, ROWZ.eq1, MY, eqAngle(d.eq[1]), 1.75, '#2b2e37', arc);
    knob(x, ROWZ.eq0, MY, eqAngle(d.eq[0]), 1.75, '#2b2e37', arc);
    knob(x, ROWZ.filter, MY, d.filter * 135 * DEG, 1.9, '#363a46', '#ffd36a');
    button(x, ROWZ.cue, MY, 1.15, d.cue ? 1 : 0, 'hsla(35,95%,58%,A)', 'CUE');
    if (d.echo > .01) { const p = P(x + (i ? -3.2 : 3.2), MY + .3, -25.5); g.fillStyle = hsl(30, 95, 60, .4 + .6 * d.echo); g.beginPath(); g.arc(p[0], p[1], .45 * p[2], 0, TAU); g.fill(); }
    // channel VU
    const n = 15, vx = i ? 2.3 : -2.3, lit = Math.round(d.level * n);
    for (let k = 0; k < n; k++) {
      const z0 = lerp(2, -17.5, k / n), z1 = z0 - 1.05, on = k < lit;
      fill([P(vx - .55, MY + .02, z1), P(vx + .55, MY + .02, z1), P(vx + .55, MY + .02, z0 - .25), P(vx - .55, MY + .02, z0 - .25)],
        on ? (k >= 13 ? '#ff4545' : k >= 10 ? '#ffc23a' : '#2fe07a') : '#121418');
    }
    // channel fader cap at the true value
    const fz = lerp(FADZ[0], FADZ[1], d.fader);
    box(x - 1.5, x + 1.5, MY, MY + 1.4, fz - .75, fz + .75, '#c9ccd5', '#777c88', '#9196a2'); line(P(x - 1.4, MY + 1.41, fz), P(x + 1.4, MY + 1.41, fz), '#24262d', 1.4);
  }
  const echo = Math.max(S.decks[0].echo, S.decks[1].echo);
  button(ECHO[0], ECHO[1], MY, 1.1, echo > .01 ? .4 + .6 * echo : 0, 'hsla(30,95%,58%,A)', 'ON');
  knob(0, -21.5, MY, (echo * 270 - 135) * DEG, 1.6, '#3a2c22', echo > .01 ? '#ff9d2e' : null);
  const xz = lerp(-7, 7, S.xfade) * .86;
  box(xz - .8, xz + .8, MY, MY + 1.4, XFZ - 1.1, XFZ + 1.1, '#c9ccd5', '#777c88', '#9196a2'); line(P(xz, MY + 1.41, XFZ - 1), P(xz, MY + 1.41, XFZ + 1), '#24262d', 1.4);
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hslRgb = (h, s, l) => rgbOf(h).map(c => l + s * Math.min(l, 1 - l) * (2 * c - 1));
export const stats = { cpu: 0, gpu };   // the last frame's booth CPU time and (where the browser can tell) GPU time, in ms
let bpos = 0, lastDt = 1 / 60, camU = null, lookId = '', lookU = null;

export function drawBooth(canvas, st) {
  const t0 = performance.now();
  if (canvas !== cvs || !g) { cvs = canvas; g = canvas.getContext('2d'); cacheKey = ''; }
  const glc = glCanvas(); if (!g || glc === undefined) return;
  const W = st.W, H = st.H, dpr = st.dpr || 1, real = clamp(+st.dt || 0, 0, .1), dt = lastDt = Math.min(real, Math.max(1 / 30, lastDt * 1.25)), calm = !!st.calm;   // after a page stall the body goes on from where it was, instead of jumping the gap
  const deck = i => { const d = (st.decks && st.decks[i]) || {}; return {
    title: d.title || String(d.name || '').split(' · ')[0], genre: d.genre || String(d.name || '').split(' · ')[1] || '', key: d.key || '', bpm: +d.bpm || 0, rate: +d.rate || 1, pos: +d.pos || 0, first: +d.first || 0, dur: +d.dur || 0, peaks: d.peaks,
    playing: !!d.playing, cue: !!(d.pfl ?? d.cue), trim: +d.trim || 0, sync: !!d.sync, preview: !!d.preview, loading: d.loading ?? 1, master: d.master == null ? null : !!d.master, pitch: +d.pitch || +d.rate || 1, fader: clamp(+d.fader || 0), eq: [0, 1, 2].map(k => +(d.eq || [])[k] || 0), filter: clamp(+d.filter || 0, -1, 1), echo: clamp(+d.echo || 0), level: clamp(+d.level || 0) }; };
  const S = { ...st, decks: [deck(0), deck(1)], xfade: clamp(st.xfade == null ? .5 : +st.xfade), beat: { phase: 0, bpm: 125, pos: 0, ...st.beat }, bands: { low: 0, mid: 0, high: 0, ...st.bands },
    moves: (Array.isArray(st.moves) ? st.moves : []).filter(m => m && typeof m.at === 'number' && m.what), section: st.section || 'groove' };
  // a smooth beat clock: run at the tempo and lean gently towards the engine's position; jump only when it really jumps
  bpos += real * (+S.beat.bpm || 125) / 60;
  const err = (+S.beat.pos || 0) - bpos; bpos += calm || Math.abs(err) > .25 ? err : err * (1 - Math.exp(-real * 3));
  S.beat.pos = bpos; S.beat.phase = ((bpos % 1) + 1) % 1;
  const fam = HUE[st.family] != null ? st.family : familyOf(st.track && st.track.genre) || 'techno', mix = st.mixing && typeof st.mixing === 'object' ? st.mixing : null;
  if (mix && !wasMix) fromFam = fam; wasMix = !!mix;
  const famA = mix ? fromFam || fam : fam, famB = HUE[st.familyTo] != null ? st.familyTo : famA, mk = mix ? clamp(+mix.k || 0) : 0;
  if (DJS[st.dj]) who = st.dj;
  const show = STAGE[who], hue = show ? show.hue : Math.round(lerpHue(HUE[famA], HUE[famB], mk));
  const D = DJS[who], LK = D.look, C = char2D(LK), Hcm = LK.H || 175; SKIN = C.skin; UPPER = .186 * Hcm; FORE = .146 * Hcm; HAND = (LK.hand || .108) * Hcm;
  T += dt;
  const sec = S.section, ph = S.beat.phase, pos = S.beat.pos, amp = calm ? .3 : 1;
  if (st.drop || (prevSec === 'build' && sec !== 'build' && sec !== 'break')) dropPos = pos;
  if (pos < dropPos) dropPos = -1e9;                                                    // a new set restarted the beat count
  prevSec = sec;
  const dropBar = (pos - dropPos) / 4;
  // the wall, haze and lamps follow the music's level over two seconds, never each beat (that shook); drops and builds still light them
  [sec === 'break' ? 0 : .3 * S.bands.low, S.bands.mid].forEach((v, i) => { lights[i] += ((+v || 0) - lights[i]) * (1 - Math.exp(-dt / 2)); });
  S._drop = clamp(1 - dropBar / 3); S._build = sec === 'build' ? clamp(+st.build || 0) : 0;
  if (S.press && (+S.press.age || 0) < .2) { pressT = T - (+S.press.age || 0); pressKey = S.press.key; }
  const pAge = T - pressT;

  // fit the scene: CDJ outer edges across the width, DJ's head to the table edge above the page's buttons. Upright (a phone) closer in: the decks run off
  // the sides, and the page slides the picture (--home, --set) so that head to table edge is centred in the room above its words, or between its title and buttons
  const avail = H - 104 * dpr; F = 1; OX = OY = 0;
  const q = [P(-67, 0, 16), P(67, 0, 16), P(0, 84, -50), P(0, 0, 21)], up = H > W;
  F = Math.min(W * (up ? 1.5 : .97) / (q[1][0] - q[0][0]), (up ? Math.max(H * .4, H - 380 * dpr) : avail * .97) / (q[3][1] - q[2][1]));
  OX = W / 2; OY = avail - F * q[3][1] - 4 * dpr; S._u = F / 900;
  const key = `${W}x${H}x${F.toFixed(2)}${S.layers ? 'x4' : ''}`;
  if (key !== cacheKey) { if (up) for (const [name, a, b] of [['--home', 28, 330], ['--set', 84, 150]]) canvas.style?.setProperty(name, `${Math.round((a + (H / dpr - b)) / 2 - (OY + F * (q[2][1] + q[3][1]) / 2) / dpr)}px`); rings.clear(); staticLayer(W, H, hue, !!S.layers); cacheKey = key; camU = { CAM, FW, RT, UV: UP, PR: [F, OX, OY], CH: H }; }

  // ---- personality: the dance follows the genre (blended across a mix) with the DJ's own flavour; face and free hands follow the moment ----
  const own = STYLES[D.dance || STYLE_OF[famA]] || STYLES.tight;
  for (let j = 0; j < style.length; j++) style[j] += (lerp(lerp(STYLES[STYLE_OF[famA]][j], STYLES[STYLE_OF[famB]][j], mk), own[j], .4) - style[j]) * (1 - Math.exp(-dt * 1.5));
  const [SW, HIP, NOD, SHARP, HUNCH, BOUNCE, ROLL, RATE, , EYESUP] = style;
  // every motion is a smooth periodic curve of the beat position, blended (never switched) between rates. The body moves on every
  // second beat: on every beat (2.3 a second at 140 BPM) it looked like shaking. Only the end of a build goes to every beat.
  const slow = pos / 2;
  const e2 = 1 - Math.exp(-dt * 2);
  energy += ((sec === 'break' ? .35 : sec === 'build' ? 1 + .9 * S._build : 1 + .4 * S._drop) - energy) * e2;
  wHalf += ((sec === 'break' ? 1 : 0) - wHalf) * e2; wDbl += ((sec === 'build' && S._build > .75 ? 1 : 0) - wDbl) * e2;
  const p = SHARP / 2, w2 = clamp(RATE - 1 + wDbl), curve = x => Math.pow((1 + Math.cos(TAU * x)) / 2, p) - 1 / Math.sqrt(Math.PI * (p + .25));
  const pulse = (1 - wHalf) * lerp(curve(slow), curve(slow * 2), w2) + wHalf * curve(slow / 2);   // zero-mean, peaks on the beat
  const hit = Math.pow((1 + Math.cos(TAU * slow)) / 2, 3);                                 // 0..1, for pumps
  const swayX = amp * SW * lerp(Math.sin(slow * Math.PI), 1.5 * Math.sin(slow * Math.PI / 4), wHalf), hipX = amp * HIP * Math.cos(slow * Math.PI);
  const shRoll = amp * ROLL * 1.6 * lerp(Math.sin(slow * Math.PI), Math.sin(slow * TAU), w2), circle = amp * ROLL * Math.sin(slow * Math.PI / 2);
  // ---- jobs: every real move is a job for one hand, from `leave` (the hand sets off) to at + dur + hold (it lets go).
  // B's engine sends id, hand, leave, look and hold; until it does, the hand on the control's side takes it (the other if
  // that one is busy), leaving 0.55 s before `at` as before, or earlier when the reach needs longer.
  const keep = h => ({ p0: h.tip.slice(), d0: h.dir.slice(), b0: h.back.slice(), o0: h.off.slice(), q0: h.curl.slice(), v0: (h.vt || [0, 0, 0]).slice() });   // the hand as it sets off (last frame)
  for (const m of S.moves) {
    const at = T + m.at, key = m.id ?? `${m.deck}|${m.what}`, ok = v => typeof v === 'number' && v <= m.at && m.at - v < 10 ? T + v : null;   // B's times, on `at`'s clock
    let j = jobs.find(j => j.key === key && (m.id != null || Math.abs(j.at - at) < .6));
    if (!j) jobs.push(j = { key, id: m.id ?? `b${++seq}` });
    Object.assign(j, { m, at, seen: T, grasp: GRASP[kindOf(m.what)], end: at + Math.max(+m.dur || 0, .08) + (m.hold ?? .12), c: control(S, m),
      bLeave: ok(m.leave), bLook: ok(m.look), bHand: m.hand === 0 || m.hand === 1 ? 1 - m.hand : -1 });   // B's hand 0 is the DJ's left: hands[1]
    j.contact = at - j.grasp;
  }
  jobs = jobs.filter(j => j.seen === T || hands.some(h => h.job === j));
  for (const h of hands) if (h.job?.held && h.job.seen !== T) h.job.c = control(S, h.job.m);        // the engine has forgotten that move, the hand is still on its control
  for (const j of jobs.filter(j => j.took == null && T < j.end).sort((x, y) => x.contact - y.contact)) {
    const near = j.c.tip[0] < 0 ? 0 : 1, pref = j.bHand >= 0 ? [j.bHand] : Math.abs(j.c.tip[0]) > 30 ? [near] : [near, 1 - near],   // no reaching across to the far CDJ
       h = hands[pref.find(k => !hands[k].job || hands[k].job.held) ?? -1];
    const from = h || hands[pref[0]], need = j.contact - reach(sub(j.c.tip, from.tip || j.c.tip), j.c.w, from.vt);   // the latest start from where the hand really is
    j.leave = Math.min(j.bLeave ?? j.at - .55, need); j.look = Math.min(j.bLook ?? j.contact - .7, j.leave - .15);
    if (!h || !h.tip || T < j.leave) continue;
    j.took = T - dt; j.hand = hands.indexOf(h);
    if (h.job && same(h.job, j)) Object.assign(j, keep(h), { t0: T - 9, dur: .1, arc: 0, eta: j.contact, touch: T, aim: j.c.tip.slice(), av: [0, 0, 0] });   // the hand is on it already
    h.job = j; h.ret = null;
  }
  for (const h of hands) { const j = h.job; if (!j || j.touch != null || j.eta - j.contact < .04) continue;   // a new reach, or one the music got ahead of in a page stall: (re)plan it from the hand's place and speed
    const d = sub(j.c.tip, h.tip), dur = Math.max(j.contact - T + dt, quickest(d, h.vt));   // never faster than a hand: a late start means a late contact, and M3 shows it
    Object.assign(j, keep(h), { t0: T - dt, eta: j.contact, dur, arc: Math.min(clamp(.12 * len(d), 2, 8), 29 * dur * dur) }); j.aim ??= j.c.tip.slice(); j.av ??= [0, 0, 0]; }   // (an arc of a short reach is lower: at most 7 m/s2)
  const busy = hands.map(h => !!h.job), cueDeck = S.decks.findIndex(d => d.cue), soon = jobs.some(j => j.took == null && j.leave != null && j.leave - T < 8 * 60 / (+S.beat.bpm || 125) + 1.3);
  const quick = pressKey === 'SKIP' && pAge < 2.5;

  // ---- eyes first: from a move's `look` to its contact (+0.2 s) the head turns to it, minimum jerk at <= 250 deg/s, and
  // tracks it. Buttons and knobs win over faders, which are ridden by feel once gripped. Otherwise the head is free.
  const fad = j => kindOf(j.m.what) === 'fader';
  const headTo = c => { const dx = c[0] - lastHead[0], dz = c[2] - lastHead[2];            // the head takes ~0.6 of the gaze, the eyes the rest
    return [clamp(.6 * Math.atan2(dx, dz), -LIM.yaw, LIM.yaw), clamp(.55 * Math.atan2(lastHead[1] - c[1], Math.hypot(dx, dz)), -LIM.up, LIM.down)]; };
  const eyes = jobs.filter(j => !(fad(j) && hands.some(h => h.job?.held && same(h.job, j))) && j.look != null && T >= j.look && T < Math.min(j.contact + .05, j.end)).sort((x, y) => fad(x) - fad(y) || x.contact - y.contact), lj = eyes[0];
  const pair = eyes.filter(j => fad(j) === fad(lj) && j.contact - lj.contact < .65 && len(sub([...headTo(j.c.tip), 0], [...headTo(lj.c.tip), 0])) < .26);     // two controls worked together (a bass swap): the head points between them, the eyes flick
  let lookX = 0, lookDown = .3 + HUNCH * .025 - EYESUP * .38, smile = LK.smile, brow = -HUNCH * .03 + EYESUP * .3, open = 0, roll = swayX * .012 + circle * .05, lid = ROLL * .3, aim = null;
  if (lj) { const c = pair.reduce((o, j) => add(o, mul(j.c.tip, 1 / pair.length)), [0, 0, 0]); lookX = lj.c.tip[0]; lookDown = .42; brow = .15; lid = 0; aim = headTo(c); aim.id = pair.map(j => j.id).join(); }
  else if (cueDeck >= 0) { lookX = -CDJX[cueDeck] * .9; lookDown = .36; }
  else if (sec === 'groove' && Math.floor(pos / 4) % 8 === 7) { lookDown = -.02; smile = Math.max(smile, .5); }
  if (sec === 'break') { lid = .85; lookDown = .05; smile = Math.max(smile, .3); }
  if (S._drop > 0) { open = .8 * clamp(1 - dropBar * 1.5); brow = .8; lookDown = -.08; smile = Math.max(smile, .6); lid = 0; }
  if (pressKey === 'UP' && pAge < 1.8) { lookX = 0; lookDown = -.08; smile = 1; brow = .7; lid = 0; }
  if (pressKey === 'DOWN' && pAge < 1.8) { lookX = 25; lookDown = .2; smile = -.35; brow = -.8; roll = .16; lid = 0; }
  if (quick) { lookDown = .45; brow = -.3; lid = 0; }
  if (pose.lift > .5 && busy[cupSide]) roll += cupSide ? .2 : -.2;                                            // the shoulder holds the cup when the hand is busy
  if (T > blinkAt) blinkAt = T + 2.2 + 3 * Math.abs(Math.sin(T * 7.7)); const blinking = T > blinkAt - .12;
  // a cup goes to the ear when the hand has it, stays there while cueing, and comes down with the hand that takes it off
  const phones = jobs.filter(j => j.m.what === 'phones'), next = phones.find(j => j.touch == null), last = phones.findLast(j => j.touch != null);   // (jobs come in time order and stay 4 s after they end)
  if (pose.lift < .05 && (cueDeck >= 0 || next)) cupSide = 1 - (cueDeck >= 0 ? cueDeck : next.m.deck);
  const cupUp = cueDeck === 1 - cupSide || !!last && last.m.to !== 0 || next?.m.to === 0 && next.at - T < 3 && pose.lift > .5;
  spring(pose, pv, 'lift', cupUp ? 1 : 0, 7, dt);
  spring(pose, pv, 'still', cupUp || phones.some(j => j.took != null && T < j.end) ? 1 : 0, 4, dt);   // the dance settles while listening to it
  if (aim) {
    if (turn.id !== aim.id) turn = { id: aim.id, t0: T, y0: pose.yaw, p0: pose.pitch, vy: pv.yaw || 0, vp: pv.pitch || 0, dur: Math.max(.15, 1.875 * Math.hypot(aim[0] - pose.yaw, aim[1] - pose.pitch) / HEADW) };
    const t = T - turn.t0, u = clamp(t / turn.dur), s = mj(u), k = t * (1 - u) ** 2, y0 = pose.yaw, p0 = pose.pitch;
    pose.yaw = turn.y0 + (aim[0] - turn.y0) * s + turn.vy * k; pose.pitch = turn.p0 + (aim[1] - turn.p0) * s + turn.vp * k;
    if (dt > 0) { pv.yaw = (pose.yaw - y0) / dt; pv.pitch = (pose.pitch - p0) / dt; }
  } else { turn.id = null; spring(pose, pv, 'yaw', clamp(lookX / 90, -.45, .45) + circle * .07, 9, dt); spring(pose, pv, 'pitch', lookDown, 9, dt); }
  spring(pose, pv, 'roll', roll, 9, dt); pose.yaw = clamp(pose.yaw, -LIM.yawMax, LIM.yawMax); pose.roll = clamp(pose.roll, -LIM.roll, LIM.roll);
  spring(pose, pv, 'smile', smile, 9, dt); spring(pose, pv, 'brow', brow, 13, dt); spring(pose, pv, 'open', open, 12, dt);
  spring(pose, pv, 'lid', blinking ? 1 : lid, blinking ? 45 : 25, dt);
  spring(pose, pv, 'gx', clamp(lookX / 40, -1, 1), 14, dt); spring(pose, pv, 'gy', clamp(lookDown * 2.5, -1, 1), 14, dt);
  const pulseH = (1 - wHalf) * lerp(curve(slow - .14), curve(slow * 2 - .18), w2) + wHalf * curve(slow / 2 - .09);
  const nodNow = amp * NOD * energy * pulseH * (1 - .6 * pose.still) + (pressKey === 'UP' && pAge < 1.2 ? .1 * Math.sin(pAge * TAU) ** 2 : 0);

  // body: hunch for techno, bounce with the beat, sway and roll the shoulders; lean in (8 cm of trunk at most) only for a
  // control past 80% of the arm's reach
  const want = [0, 0, 0], arm = UPPER + FORE + HAND;
  for (const h of hands) if (h.job) { const c = h.job.c.tip, sh = [h.side * C.sh, 38, -50], need = clamp(len(sub(c, sh)) - .8 * arm, 0, 8), dz = Math.max(0, c[2] - sh[2]), k = need / (Math.hypot(c[0] - sh[0], dz) || 1);
    want[0] += (c[0] - sh[0]) * k * .4; want[2] = Math.max(want[2], dz * k); want[1] = Math.min(want[1], -need * .3); }
  const wl = len(want); if (wl > 8) for (let j = 0; j < 3; j++) want[j] *= 8 / wl;
  for (let j = 0; j < 3; j++) spring(pose.lean, leanV, j, want[j], 7, dt);
  const bob = -amp * BOUNCE * energy * pulse * (1 - .6 * pose.still), hunch = amp * HUNCH * (sec === 'break' ? .3 : 1), L = pose.lean;
  const J = { sh: [-C.sh, C.sh].map((x, i) => [x + L[0] + swayX * .8, 38 + bob + L[1] - hunch * .35 + (i ? -shRoll : shRoll), -50 + L[2] + hunch]),
    neck: [L[0] + swayX, 43 + bob + L[1] - hunch * .4, -50 + L[2] * 1.05 + hunch * 1.2], hipX };
  J.head = [J.neck[0] + Math.sin(pose.roll) * 4, J.neck[1] + 14.5 - Math.hypot(nodNow, .02) * 3, J.neck[2] + 1.5 + nodNow * 6]; lastHead = J.head;
  const basePitch = pose.pitch; pose.pitch = clamp(pose.pitch + nodNow, -LIM.up - .2, LIM.down + .2);
  const ends = [...J.head, pose.yaw * .45]; if (!hairP[1]) hairP.splice(0, 4, ...ends);
  for (let j = 0; j < 4; j++) for (let i = 0, n = Math.ceil(dt * 120), h = dt / n; i < n; i++) { hairV[j] += ((j === 3 ? 30 : 42) * (ends[j] - hairP[j]) - (j === 3 ? 7 : 6.5) * hairV[j]) * h; hairP[j] += hairV[j] * h; }   // the ends swing after the head like a pendulum, turn less than it does, and settle
  const soft = (v, m) => m * Math.tanh(v / m); sway[0] = soft((hairP[0] - J.head[0]) * 1.5 + pose.roll * -3, 4.5); sway[1] = soft((hairP[2] - J.head[2]) * 1.2, 2); sway[2] = pose.yaw * .8; sway[3] = hairP[3];
  hairLag[0] = clamp((hairP[0] - J.head[0]) * 1.3, -4, 4); hairLag[1] = clamp((J.head[1] - hairP[1]) * 1.3, -3, 3);
  const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
  const rot = ([x, y, z]) => { [x, z] = [x * cy + z * sy, -x * sy + z * cy]; [y, z] = [y * cp - z * sp, y * sp + z * cp]; return [x * cr + y * sr, -x * sr + y * cr, z]; };   // head space -> world
  cups = [-1, 1].map((sd, k) => { const l = k === cupSide ? pose.lift : 0, rest = k ? [8.5, -1, 5] : [-8, -1.5, 5.5]; return [lerp3(add(J.neck, rest), add(J.head, rot([sd * (LK.head[0] + 1.6), .2, -.7])), l), nrm(lerp3([sd * .45, .55, .7], rot([sd, 0, 0]), l))]; });
  J.cupL = cups[0][0]; J.cupR = cups[1][0];

  // free hands dance in the genre's way (targets blended across a mix): [tip, direction, fingers, back of the hand]
  const dance = (name, h, i, sh) => {
    const sd = h.side;
    if (name === 'trance') return [[sh[0] + sd * 17 + swayX, sh[1] + 6 + 4 * Math.sin(pos * Math.PI / 2 + i), sh[2] + 6], [sd * .5, .6, .3], 'open', [0, 0, -1]];
    if (name === 'psy') { const a = pos * Math.PI / 2 * (i ? 1 : -1); return [[sd * 11 + 4 * Math.cos(a), 27 + 4 * Math.sin(a) + bob, -30], [0, .2, 1], 'fist', [0, 1, .2]]; }
    if (name === 'play') { const up = Math.max(0, Math.sin(pos * Math.PI / 2 + i * Math.PI)); return [[sh[0] + sd * (10 - 4 * up), sh[1] + 4 + 20 * up + 3 * hit, sh[2] + 8], [sd * .15, lerp(.2, 1, up), lerp(.9, .15, up)], 'point', [0, lerp(1, 0, up), lerp(0, -1, up)]]; }
    if (name === 'smooth' && (Math.floor(pos / 32) + i) % 2) return [[sh[0] + sd * 4 + swayX, 26 + 3 * Math.sin(slow * Math.PI + i), -32], [sd * .3, -.2, 1], 'flat', [0, 1, 0]];
    if (name === 'smooth' || S.layers) return [[sd * 24 + swayX * .5, -9, -45], [0, -1, .15], 'flat', [sd, 0, 0]];
    return [[sd * 23, .6 + .4 * bob, -36], [-sd * .2, -.3, .9], 'flat', [0, 1, 0]];                 // techno: hands planted by the gear, bouncing (where decks 3 and 4 stand, if they are there: then the arms hang)
  };
  const handDance = f => D.dance === 'play' && Math.floor(pos / 16) % 2 ? 'play' : STYLE_OF[f];   // the playful DJ breaks out on every other 16 beats
  const freePose = (h, i, sh) => {                       // where a free hand wants to be; the poses were set for the wrist of an 8.5 cm hand
    const sd = h.side; let tip, dir, hp2 = 'flat', back = [0, 1, 0];
    if (i === cupSide && pose.lift > .3 && cupUp) { [tip, dir, back] = onCup(); hp2 = 'cup'; }   // a cup at the ear is held, through a drop too
    else if (S._drop > 0 && !soon) {                                                        // drop: hands up, fist pumps, then a wave
      const pump = calm ? 0 : hit, wave = calm ? 0 : 6 * Math.sin(pos * Math.PI / 2);
      if (dropBar < 1) { tip = [sh[0] + sd * 14, sh[1] + 31, sh[2] + 6]; dir = [sd * .3, 1, .1]; hp2 = 'open'; back = [0, 0, -1]; }
      else if (dropBar < 2) { tip = [sh[0] + sd * 9, sh[1] + 24 + 8 * pump, sh[2] + 8]; dir = [0, 1, .2]; hp2 = 'fist'; back = [0, .3, 1]; }
      else { tip = [sh[0] + sd * 13 + wave, sh[1] + 29, sh[2] + 6]; dir = [sd * .2 + wave * .05, 1, .1]; hp2 = 'open'; back = [0, 0, -1]; }
    }
    else if (sec === 'build' && S._build > .35 && i === 1 && !soon) { const p2 = calm ? 0 : 4 * hit * wDbl; tip = [sh[0] + 11, sh[1] + 24 + 6 * S._build + p2, sh[2] + 7]; dir = [.1, 1, .15]; hp2 = S._build > .75 ? 'fist' : 'open'; back = [0, 0, -1]; }
    else if (sec === 'break' && i === 1 && !soon) { tip = [sh[0] + 12 + 3 * Math.sin(pos * Math.PI / 4), sh[1] + 30, sh[2] + 5]; dir = [.2, 1, .1]; hp2 = 'open'; back = [0, 0, -1]; }
    else if (pressKey === 'DOWN' && pAge < 1.8 && i === 1) { tip = [J.head[0] + 1, J.head[1] - 10, J.head[2] + 7]; dir = [-.3, .8, .4]; hp2 = 'fist'; back = [.3, .2, 1]; }
    else {
      const A = dance(handDance(famA), h, i, sh), B = dance(handDance(famB), h, i, sh);
      tip = A[0].map((v, j) => lerp(v, B[0][j], mk)); dir = A[1].map((v, j) => lerp(v, B[1][j], mk)); hp2 = mk < .5 ? A[2] : B[2]; back = mk < .5 ? A[3] : B[3];
      if (calm) tip = A[0].map((v, j) => lerp(v, [sd * 23, S.layers ? -9 : .6, -36][j], .6));
    }
    dir = nrm(dir); if (hp2 !== 'cup') tip = add(tip, mul(dir, HAND - 8.5));
    return [tip, dir, hp2, back];
  };
  const FLAT = [18.9, 0, 0];                              // a free hand's point is its middle fingertip
  for (const h of hands) {
    const i = h.side < 0 ? 0 : 1, F0 = freePose(h, i, J.sh[i]), j = h.job, f = h.free, v = h.vf, goal = [F0[0], F0[1], F0[3], TOUCH[F0[2]] || FLAT, FINGERS[F0[2]] || FINGERS.flat];
    if (!f.p) { f.p = F0[0].slice(); Object.assign(h, { tip: f.p, dir: F0[1], back: F0[3], off: FLAT, curl: goal[4], ret: { t0: -9, dur: .1, ...keep({ tip: f.p, dir: F0[1], back: F0[3], off: FLAT, curl: goal[4] }) } }); [f.d, f.b, f.o, f.q] = goal.slice(1).map(x => x.slice()); }
    follow(f.p, v.p, goal[0], 7, dt);                      // the free hand: always running, and capped, so dancing stays inside M1 and M2 and a hand that lets go has a steady place to go
    [f.d, f.b, f.o, f.q].forEach((x, n) => x.forEach((_, k) => spring(x, v[n], k, goal[n + 1][k], 8, dt)));
    if (j) j.held = T > j.end && staysOn(j, jobs, i, T, 240 / (+S.beat.bpm || 125)) && !(S._drop > 0 && !jobs.some(o => o.took == null && o.bHand === i && o.contact - T < 3));   // (a drop is danced with both hands)
    if (j && T > j.end && !j.held) { h.job = null; h.ret = { t0: T - dt, ...keep(h), dur: Math.max(.3, quickest(sub(f.p, h.tip), h.vt) * 1.6) }; }
    const was = h.tip;
    const go = (o, to, s, t, dur, up) => { const u = clamp(t / dur), k = t * (1 - u) ** 3 * (1 + 3 * u); h.tip = lerp3(o.p0, to[0], s).map((x, n) => x + o.v0[n] * k + (n === 1 ? up : 0)); h.dir = nrm(lerp3(o.d0, to[1], s)); h.back = lerp3(o.b0, to[2], s); h.off = lerp3(o.o0, to[3], s); h.curl = lerp3(o.q0, to[4], s); };   // all of the hand goes on one minimum-jerk s, carrying its speed at the start
    if (h.job) {
      follow(j.aim, j.av, j.c.tip, 25, dt);                  // a control that moves during the reach (the cup on a nodding head) is chased as a hand would
      const c = j.c, t = T - j.t0, u = clamp(t / j.dur), up = 64 * (u * (1 - u)) ** 3 * j.arc;   // the arc's bump starts and ends at rest (a sine would kick the hand)
      const dip = c.press && T >= j.at && T < j.at + Math.max(+j.m.dur || 0, .1) ? -.15 : 0;                             // a button goes down 1.5 mm
      const to = u < 1 ? j.aim : c.tip, out = sub(to, J.sh[i]), k = (UPPER + FORE + len(TOUCH[c.pose] || FLAT) * HAND / 18.9 - 2) / len(out);     // farther than the arm goes: as far as it goes
      go(j, [k < 1 ? add(J.sh[i], mul(out, k)) : to, dirOn(c), c.back || [0, 1, 0], TOUCH[c.pose] || FLAT, FINGERS[c.pose]], mj(u), t, j.dur, up + dip);
      const d = len(sub(h.tip, was)) / (240 * dt || 1); if (u >= 1 && d > 1) h.tip = add(was, mul(sub(h.tip, was), 1 / d));   // a fader slammed in 50 ms: the hand stays a hand, a frame behind
      h.ph = u < 1 ? 'r' : 'c'; h.grip = u < 1 ? 0 : c.ang || 0; if (u > .5) h.pose = c.pose; if (u >= 1 && j.touch == null) j.touch = T;
    } else {                                               // letting go: lift 1.5 cm, then a minimum-jerk path back to the free hand, and on with it
      const t = T - h.ret.t0, s = mj((t - .12) / h.ret.dur); go(h.ret, [f.p, f.d, f.b, f.o, f.q], s, t, .12 + h.ret.dur, 1.5 * mj(t / .12) * (1 - s));
      h.ph = s < 1 ? 'l' : 'f'; if (s > .5) h.pose = F0[2];
    }
    if (dt > 0) h.vt = mul(sub(h.tip, was), 1 / dt);
  }
  const behind = h => h.tip[2] < -38 && h.tip[1] < 4;                                   // hidden by the gear
  for (const h of hands) { armTo(h, J.sh[h.side < 0 ? 0 : 1], dt); spring(h, h.v, 'front', behind(h) ? 0 : 1, 16, dt); }
  if (trace) {                                                                          // ?debug: what M1-M4 are measured on
    const r = v => Math.round(v * 1000) / 1000;
    const hand = h => { const c = h.job && h.ph === 'c' ? h.job.c.tip : null; return { p: h.cp.map(r), el: h.el.map(r), wr: h.wrIK.map(r), job: h.job?.id ?? null, ph: h.ph, err: c && r(len(sub(h.cp, c))) }; };
    const gaze = {}; for (const j of jobs) if (!fad(j) && T > j.contact - 3 && T <= j.contact + .1) { const a = headTo(j.c.tip); gaze[j.id] = r(Math.hypot(a[0] - pose.yaw, a[1] - basePitch)); }   // how far the head is off each coming knob or button, rad
    trace.trace.push({ t: r(T), a: hand(hands[0]), b: hand(hands[1]), yaw: r(pose.yaw), pitch: r(basePitch), lean: pose.lean.map(r), gaze });
    if (trace.trace.length > 20000) trace.trace.splice(0, 2000);
    for (const j of jobs) trace.jobs[j.id] = { what: j.m.what, deck: j.m.deck, kind: kindOf(j.m.what), at: r(j.at), leave: j.leave == null ? null : r(j.leave), look: j.look == null ? null : r(j.look),
      contact: r(j.contact), took: j.took == null ? null : r(j.took), touch: j.touch == null ? null : r(j.touch), hand: j.hand ?? null, fromB: j.bLeave != null };
  }
  const arm2D = h => {                                                                    // the 2D fallback: one continuous stroke per arm
    const sh = PV(J.sh[h.side < 0 ? 0 : 1]), E = PV(h.el), Wr = PV(h.wrIK), mid = PV(add(J.sh[h.side < 0 ? 0 : 1], mul(sub(h.el, J.sh[h.side < 0 ? 0 : 1]), .5)));
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = SKIN[1]; g.lineWidth = 6.4 * LK.body[3] * E[2]; g.beginPath(); g.moveTo(mid[0], mid[1]); g.lineTo(E[0], E[1]); g.lineTo(Wr[0], Wr[1]); g.stroke();
    g.strokeStyle = C.shirt; g.lineWidth = 9.6 * LK.body[3] * sh[2]; g.beginPath(); g.moveTo(sh[0], sh[1]); g.lineTo(mid[0], mid[1]); g.stroke();
    drawHand(h, Wr, PV(h.end));
  };

  // ---- draw ----
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.lineJoin = 'round';
  const beatK = lights[0];
  let rect = null;
  if (glc) {
    // the figure's screen rectangle and bounding sphere, from its parts (the body below the table top is hidden anyway)
    const lng = C.long, pts = [[J.head, lng ? 17 : 15], [J.neck, 9], [J.sh[0], 9], [J.sh[1], 9], [[J.neck[0], 22, J.neck[2]], 21], [[J.hipX, 3, J.neck[2]], 20],
      ...hands.flatMap(h => [[h.el, 6], [h.wrIK, 6], [h.end, 10]])];
    if (lng) pts.push([[J.neck[0], J.neck[1] - (LK.len || 11), J.neck[2] + 3], 12]);
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (const [c, r] of pts) { for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], c[j] - r); hi[j] = Math.max(hi[j], c[j] + r); } const s = PV(c); x0 = Math.min(x0, s[0] - r * s[2]); x1 = Math.max(x1, s[0] + r * s[2]); y0 = Math.min(y0, s[1] - r * s[2]); y1 = Math.max(y1, s[1] + r * s[2]); }
    x0 = Math.max(0, Math.floor(x0 - 2)); y0 = Math.max(0, Math.floor(y0 - 2)); rect = [x0, y0, Math.min(W, Math.ceil(x1 + 2)) - x0, Math.min(H, Math.ceil(y1 + 2)) - y0];
    if (lookId !== LK) { lookId = LK; lookU = { SKIN: linear(LK.skin), HAIRC: linear(LK.hairC || '#000000'), SHIRT: linear(LK.shirt), TRIM: linear(LK.trim), LIPC: linear(LK.lips), IRIS: linear(LK.iris),
      BODY: LK.body, HEADR: LK.head, HS: HAND / 12.2, LOOK: [LK.hair || 0, 0, LK.glasses || 0, LK.beard || 0], FEAT: [LK.jaw || 1, LK.nose || 1, LK.eyes || 0, LK.top || 0], MARK: [LK.tache || 0, LK.grey || 0, LK.freckles || 0, 0], LEN: LK.len || 11, CHAIN: LK.chain || 0 }; }
    const HR = [...rot([1, 0, 0]), ...rot([0, 1, 0]), ...rot([0, 0, 1])], rx = LK.head[0], N = J.neck, Hd = J.head;
    const back = cups.map(([c]) => add(c, [0, 5, -17])), band = [];                         // the headband: an arc from cup to cup behind the neck (a Bezier curve; 17 cm back clears the head)
    for (let i = 0; i < 8; i++) { const t = i / 7, s = 1 - t; band.push(...[0, 1, 2].map(j => s * s * s * cups[0][0][j] + 3 * s * s * t * back[0][j] + 3 * s * t * t * back[1][j] + t * t * t * cups[1][0][j]), 0); }
    const fu = { ...lookU, SH0: J.sh[0], SH1: J.sh[1], EL0: hands[0].el, EL1: hands[1].el, WR0: hands[0].wrIK, WR1: hands[1].wrIK, NK: N, HD: Hd, HIP: [J.hipX, -2, N[2]],
      CU0: cups[0][0], CU1: cups[1][0], CA0: cups[0][1], CA1: cups[1][1], 'BD[0]': band,
      SW: sway, HL0: [N[0] - rx + .4, N[1] - 5, N[2] - 6],
      HR, HM0: hands[0].frame, HM1: hands[1].frame, FC0: hands[0].curl.slice(0, 4), FC1: hands[1].curl.slice(0, 4), TH0: hands[0].curl.slice(4), TH1: hands[1].curl.slice(4),
      FACE: [pose.smile, pose.open, pose.brow, pose.lid], GAZE: [pose.gx, pose.gy], ARMS: [hands[0].front, hands[1].front], RIM: hslRgb(hue, .85, .6).map(c => c ** 2.2), GLOW: beatK,
      BOUND: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2] };
    // the backdrop: LED wall, haze and beams, driven by what the music does over bars (dj-visuals.js, vibe), never by single beats.
    // The lamps sweep slowly; a build turns them all in on the DJ, a drop fans them out over the room, a break dims them.
    const M = vibe(st, dt), t = calm ? T * .2 : T, rigY = P(0, 160, -130)[1], beams = [], beamC = [];
    for (let i = 0; i < 6; i++) {
      const x = W * (.08 + .168 * i), sw = (calm ? .15 : 1) * Math.sin(t * (.35 + .07 * i) + i * 2.1) * .45, aim = lerp(lerp(sw, Math.atan2(W / 2 - x, H * .5), .85 * M.tension), sw * .5 + (x - W / 2) / W * 1.5, M.release);
      beams.push(x, aim, (.045 + .12 * beatK + .05 * M.tension + .07 * M.release + .16 * M.hit) * (1 - .6 * M.open), 0); beamC.push(...hslRgb((hue + (i % 2 ? 30 : -20) + 360) % 360, .9, .65), 0);
    }
    // the wall: the DJ's own scene (the General DJ's follows the music, through black)
    const scene = show ? show.scene : SCENE_OF[mk > .5 ? famB : famA] || 3;
    if (!stage.scene) stage.scene = scene;
    stage.fade += ((stage.scene === scene ? 1 : 0) - stage.fade) * (1 - Math.exp(-dt * 2.5)); if (stage.scene !== scene && stage.fade < .03) stage.scene = scene;
    stage.flow += dt * (calm ? .25 : .5 + .6 * M.dense + 1.1 * M.tension ** 2 + .5 * M.release + 3 * M.hit * (+st.beat?.bpm || 125) / 125 - .45 * M.open);
    const pal = show ? show.pal.map(h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)) : [0, 45, -60].map(d => hslRgb((hue + d + 360) % 360, .9, .58));
    const hz = P(0, 60, -110), lamp = hslRgb(hue, .8, .7).map(c => c * (.5 + .4 * beatK));
    const bu = { HAZE: hslRgb(hue, .7, .45).map(c => c * (.1 + .12 * beatK + .1 * M.tension + .2 * M.hit)), HZ: [hz[0], hz[1]], LAMP: lamp, C1: pal[0], C2: pal[1], C3: pal[2], SCENE: stage.scene, LIFT: (.8 + .1 * M.tension + .3 * M.release + .35 * M.hit - .22 * M.open) * stage.fade, F: stage.flow, SWEEP: (pos / 32 % 1) * 3.6 - 1.8,
      MOOD: [M.tension, M.release, M.open, M.tone], HIT: [M.hit, M.ring, M.glow], 'DIAL[0]': [...M.a, ...M.b], FRONT: M.k, SOFT: M.big ? .25 : .6, RIGY: rigY, U: S._u, LEN: W * .45, BL: H * 1.25, 'BEAMS[0]': beams, 'BEAMC[0]': beamC };
    drawScene(W, H, dpr, dt, camU, bu, fu, rect);
    g.drawImage(glc, 0, 0, W, H);
  } else {
    room(S, W, H, hue);
    drawDJ(S, J, hue, C);
    hands.filter(behind).forEach(arm2D);
  }
  pose.pitch = basePitch;
  g.drawImage(cache, 0, 0);
  const known = S.decks.some(d => d.master != null), lead = known ? (S.decks[1].master ? 1 : 0) : (S.decks[1].fader * S.decks[1].level > S.decks[0].fader * S.decks[0].level) ? 1 : 0;
  flip = true; if (S.layers) for (const i of [0, 1]) drawUnit(S, i, dt); drawCDJ(S, 0, lead === 0); drawCDJ(S, 1, lead === 1); drawMixer(S); flip = false;
  for (const h of hands) if (!behind(h) && h.tip[1] < 16) {                              // soft contact shadow under a hand on the gear
    const ax = Math.abs(h.tip[0]), y = ax < 16 ? MY : S.layers && ax < 34 ? UY : CY, c = P(h.tip[0] - 1.2, y + .05, h.tip[2] - 2.5), k = clamp(1 - (h.tip[1] - y) / 10) * .45;
    g.save(); g.translate(c[0], c[1]); g.scale(1, .45); glow(0, 0, 6 * c[2], `rgba(0,0,0,${k.toFixed(3)})`); g.restore();
  }
  if (glc) drawArms(g, rect);
  else hands.filter(h => !behind(h)).forEach(arm2D);
  stats.cpu = performance.now() - t0;
}
