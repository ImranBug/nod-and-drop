// The booth's WebGL2 layer, composited by dj-booth.js into its 2D canvas:
//  - the club backdrop (LED wall, haze, light beams from the rig) per pixel: no seams, no banding;
//  - the DJ as one smooth 3D figure of signed distance fields. Smooth-min joins shoulder, elbow, wrist and fingers into a
//    single surface, so no pose can show a seam. Raymarched inside the figure's rectangle only.
// One raymarch writes two layers: the whole figure (drawn behind the gear) and the arms alone (drawn over the gear).
// Both render at full device resolution where the GPU keeps up, and in steps below it where it doesn't (the governor in
// dj-visuals.js); dj-booth.js scales them up and draws the gear and the HUD over them, always at full resolution.

import { governor, pace } from '/dj-visuals.js';

// The DJs, one row each: display name (label: how it is written, when that differs), home genre (a set style), dance, and
// look. All of them are invented characters. hair: 0 bald, 1 short, 2 long, 3 long with a fringe, 4 long and wavy,
// 5 buzz cut, 6 short curls. len: how far long hair falls below the chin. glasses: 1 thin, 2 thick black frames. tache, grey (in the
// beard), freckles: 0-1. jaw, nose: width against the usual 1; eyes: 0 round to 1 narrow. top: 0 tee, 1 bold print, 2 high collar,
// 3 sleeveless, 4 open shirt with a small pattern; chain: a silver necklace. body: shoulder half-width, waist, neck, limb scale. head: half-width,
// half-height, depth. H: height in cm (upper arm .186 H, forearm .146 H, hand .108 H, or `hand` H: the women's are smaller). smile: how much they smile while playing.
const M = { H: 175, body: [18.6, 16.5, 4.2, 1], head: [8.7, 11.1, 9.4], lips: '#8a4b3f', iris: '#3a2618' }, W = { H: 165, hand: .095, body: [16.2, 13.6, 3.5, .9], head: [8.2, 10.6, 9.1], iris: '#3a2618' };
// What runs on the LED wall behind each DJ: the scene (a branch in BACK below), the hue of the haze, lamps and rim light, 3 colours.
export const STAGE = {
  otto:     { scene: 1, hue: 20,  pal: ['#ff7a1a', '#ffc93c', '#e0245e'] },   // a spinning record in a sunburst
  sol: { scene: 2, hue: 30,  pal: ['#ff9a3c', '#a8481f', '#2a1026'] },   // a low sun over moving dunes
  nova:   { scene: 3, hue: 222, pal: ['#e8ecf5', '#ff2d3f', '#8fa2c4'] },   // white light bars, one in red
  ruby:      { scene: 4, hue: 352, pal: ['#ff2438', '#ffe9e4', '#8a1030'] },   // a red tunnel
  lulu:    { scene: 5, hue: 330, pal: ['#ff6fae', '#ffe066', '#63c7ff'] },   // floating pop-art blobs
  elio:       { scene: 6, hue: 205, pal: ['#2aa8ff', '#7af0ff', '#8a5bff'] },   // lasers, stars and northern lights
  kai:      { scene: 7, hue: 168, pal: ['#19e6b5', '#ff3fd0', '#b7ff3c'] },   // a folding kaleidoscope
  bodo:    { scene: 8, hue: 40,  pal: ['#ffb02e', '#9b3dff', '#1fd6c9'] },   // a tribal mandala, its rings turning against each other
  dizzy:   { scene: 9, hue: 52,  pal: ['#ffd400', '#ff2e88', '#19c8ff'] },   // a wall of mismatched tiles
};
export const SCENE_OF = { house: 5, minimal: 3, dub: 2, techno: 3, melodic: 6, acid: 4, trance: 6, psy: 7, darkpsy: 8 };   // the General DJ: by what is playing, in its own hue
export const DJS = {
  // the General DJ: no genre of their own, a woman or a man (dj.js `avatar`); they dance to whatever is playing
  woman:       { name: 'General DJ', look: { ...W, smile: .4, hair: 2, skin: '#d9a98a', hairC: '#3b2418', shirt: '#1f6f78', trim: '#f2b33d', lips: '#a8564e' } },
  man:         { name: 'General DJ', look: { ...M, smile: .4, hair: 1, beard: .35, skin: '#c99674', hairC: '#2b1d15', shirt: '#2b3a67', trim: '#ff8a5b' } },
  otto:        { name: 'Otto Brisk', genre: 'techno', dance: 'smooth', look: { ...M, H: 178, body: [19.6, 17.4, 4.6, 1.04], jaw: 1.1, smile: .7, hair: 6, beard: .9, skin: '#efc3a6', hairC: '#b4532a', shirt: '#e8762c', trim: '#2b2119', iris: '#4f7a5a', lips: '#b0665a' } },
  sol:         { name: 'Sol Marrow', genre: 'house', dance: 'smooth', look: { ...W, smile: .3, hair: 4, len: 10, chain: 1, skin: '#a8714f', hairC: '#6b3a1f', shirt: '#d98a2b', trim: '#8f3f1c', iris: '#5a3a1e', lips: '#8f4a3e' } },
  nova:        { name: 'Nova Ferrum', genre: 'techno', dance: 'tight', look: { ...W, H: 170, head: [8, 10.7, 9.1], smile: .1, hair: 3, len: 3, glasses: 1, top: 1, skin: '#c98f6b', hairC: '#dfe6f2', shirt: '#4a5a78', trim: '#e8ecf5', iris: '#3f5570', lips: '#9a5a52' } },
  ruby:        { name: 'Ruby Strobe', genre: 'techno', dance: 'tight', look: { ...W, smile: .3, hair: 5, top: 2, chain: 1, skin: '#7a4a34', hairC: '#c81f45', shirt: '#b3152f', trim: '#ffe9e4', iris: '#3a2114', lips: '#8c2f3a' } },
  lulu:        { name: 'Lulu Tangent', genre: 'house', dance: 'smooth', look: { ...W, H: 162, smile: .6, hair: 6, glasses: 1, freckles: .7, top: 4, skin: '#f0cbb0', hairC: '#e58fb5', shirt: '#63b7e8', trim: '#ffe066', iris: '#4a7f8c', lips: '#d0606a' } },
  elio:        { name: 'Elio Skylark', genre: 'trance', dance: 'trance', look: { ...M, H: 182, head: [8.4, 11.2, 9.3], smile: .5, hair: 2, len: 7, skin: '#b98260', hairC: '#1c1a24', shirt: '#2f7fd0', trim: '#7af0ff', iris: '#3a2a1c', lips: '#93584a' } },
  kai:         { name: 'Kai Prisma', genre: 'psy', dance: 'psy', look: { ...W, H: 168, smile: .45, hair: 2, len: 14, chain: 1, top: 3, skin: '#dba883', hairC: '#17a58a', shirt: '#7a2fb0', trim: '#b7ff3c', iris: '#2f6a58', lips: '#a8525c' } },
  bodo:        { name: 'Bodo Totem', genre: 'psy', dance: 'psy', look: { ...M, H: 184, body: [20.6, 19, 5, 1.1], head: [9.1, 11, 9.6], jaw: 1.15, smile: .6, hair: 0, beard: 1, tache: 1, top: 4, skin: '#e3b08e', hairC: '#c9b48a', shirt: '#6a3fa0', trim: '#ffb02e', iris: '#5b7f9a', lips: '#a05a50' } },
  dizzy:       { name: 'Dizzy Patch', genre: 'mix', dance: 'play', look: { ...W, H: 166, body: [16.8, 14, 3.8, .94], smile: .7, hair: 3, len: 5, glasses: 2, top: 4, skin: '#8d5a3e', hairC: '#ffd400', shirt: '#ff2e88', trim: '#19c8ff', iris: '#2c1a10', lips: '#8c4038' } },
};
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
export const linear = h => rgb(h).map(c => c ** 2.2);

const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;
// the camera, shared: a canvas pixel (y down) -> a ray from CAM
const CAMERA = `uniform vec3 CAM, FW, RT, UV, PR; uniform float CH; uniform vec2 K;   // K: rendered pixels per canvas pixel
vec3 ray(vec2 fc){ return FW * PR.x + RT * (fc.x - PR.y) - UV * ((CH - fc.y) - PR.z); }
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float dither(vec2 p){ return (h12(p) + h12(p + 17.3) - 1.) / 255.; }`;

const BACK = `#version 300 es
precision highp float;
${CAMERA}
uniform vec3 HAZE, LAMP, C1, C2, C3; uniform vec2 HZ; uniform float SCENE, LIFT, SWEEP, F, FRONT, SOFT, RIGY, U, LEN, BL; uniform vec3 HIT; uniform vec4 MOOD, DIAL[4], BEAMS[6], BEAMC[6];   // HIT: the drop, then the ring that runs out with it: where, how bright
out vec4 o;   // F: the flow, time that runs faster with the music's tension
// MOOD: how far a build has drawn together, how far a drop has released, how open a break is, how bright and melodic the record is.
// DIAL: the old chapter's dials, then the new one's: V free dials 0..1; Q scale 0..1, count 0..3, second motif 0 or 1, arrangement 0..3.
#define TEN MOOD.x
#define REL MOOD.y
#define OPN MOOD.z
#define TONE MOOD.w
vec4 V, Q;
const float PI = 3.14159265;
float sq(float x){ return x * x; }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h12(i), h12(i + vec2(1., 0.)), f.x), mix(h12(i + vec2(0., 1.)), h12(i + 1.), f.x), f.y); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float ngon(float an, float n){ return cos(PI / n) / cos(mod(an, 2. * PI / n) - PI / n); }   // a circle's radius -> a polygon's
// the wall's picture at p: x -1.24..1.24, y -.4..+.6, the DJ's head in front of the middle. Everything flows; nothing follows single beats.
vec3 stage(vec2 p){
  vec3 c = vec3(0.); int sc = int(SCENE + .5), kind = int(Q.w + .5);
  float zm = (1. + .4 * TEN - .2 * REL - .15 * OPN - .22 * HIT.x) * mix(1.2, .85, Q.x);   // a build draws the picture together, a drop throws it open
  if (sc == 1) {                              // a spinning record in a sunburst. Break: the bare record. Build: the rays wind up. Drop: they burst wide
    if (kind == 1) p.y += .42; else if (kind == 3) p.x = abs(p.x) - .8;
    float r = length(p), a = atan(p.y, p.x), q = r * zm, n = 8. + 4. * Q.y, tw = q * (1. + 5. * V.x) * sin(F * .07 + V.y * 6.) + 5. * TEN * TEN * q;
    float thin = .3 + .35 * TEN - .35 * REL, b1 = smoothstep(-.35, .35, sin(a * n + F * .4 + tw) - thin), b2 = smoothstep(-.45, .45, sin(a * (n + 8.) - F * .3 + tw * .6) - thin - .25);
    if (kind == 2) b1 = mix(b1, 1. - b1, smoothstep(-.2, .2, sin(log(r + .05) * 7. * zm - F * .5)));   // a dartboard
    vec3 lead = V.w > .6 ? mix(C2, C1, .25) * .85 : C1;
    float ring = exp(-sq((fract(q * 1.5 - F * .1) - .5) * 9.)), disc = smoothstep(.02, -.02, r - .62 - .5 * OPN), gro = .6 + .4 * sin(r * (90. + 50. * V.z));
    float rays = 1. - .85 * OPN, sheen = pow(.5 + .5 * sin(2. * a + F * .22 + .6 * sin(r * 5.)), 6.);
    c = (mix(C3 * b2 * .9, lead * (.8 + .35 * REL), b1) * rays + C2 * ring * (.2 + .4 * b1) * (rays + .6 * REL)) * smoothstep(.12, .55, r);
    float rec = max(OPN, .7 * Q.z * (1. - TEN) * (1. - .6 * REL)); c = mix(c, (C1 * .16 + mix(C2, C1, V.w) * sheen * .75) * gro * smoothstep(.2, .23, r), rec * disc) + C2 * rec * .5 * smoothstep(.012, .0, abs(r - .62 - .5 * OPN));
    float bl = a * (n + 4.) / (2. * PI) + F * .05, br = (fract(r * 2.6) - .5) / 2.6;                        // the second motif: rings of bulbs
    c += C2 * smoothstep(.026, .012, length(vec2((fract(bl) - .5) * 2. * PI * r / (n + 4.), br))) * max(Q.z * .8, REL) * (.45 + .55 * sin(floor(r * 2.6) * 2. - F * .9 + floor(bl) * .7)) * step(.35, r) * rays;
  } else if (sc == 2) {                       // a low sun over moving dunes. Break: a wide sky, the sun high. Build: it sinks, narrows and burns. Drop: it rises in rays
    vec2 s0 = vec2(kind == 1 ? -.62 : kind == 3 ? .62 : .2 * sin(F * .045), .17 + .05 * sin(F * .06) + .13 * OPN - .17 * TEN + .13 * REL); float R = (.24 + .16 * Q.x) * (1. + .2 * OPN - .25 * TEN + .4 * REL), d = length(p - s0), up = p.y - s0.y;
    vec3 sky = mix(C1 * .62, C3 * 1.6, smoothstep(-.25, .6, p.y + .2 * V.w)); c = mix(sky, mix(C2, C3 * .7, smoothstep(-.1, .5, p.y)) * .55, step(1.5, Q.y) * (1. - .6 * REL));
    vec2 sg = p * 9.; float sh = h12(floor(sg)); c += vec3(1., .85, .6) * smoothstep(.05, 0., length(fract(sg) - .5 - (vec2(sh, fract(sh * 17.)) - .5) * .7)) * step(.55, sh) * (step(1.5, Q.y) * .5 + OPN) * smoothstep(0., .3, p.y);   // stars in a night chapter, and in a break
    float an = atan(up, p.x - s0.x), ray = pow(.5 + .5 * sin(an * 14. + F * .12 + sin(an * 5. - F * .1)), 2.);
    c += C1 * exp(-d * (3.4 - 1.4 * REL)) * (.7 + .4 * TEN) + mix(C1, vec3(1., .8, .45), .4) * ray * exp(-d * 1.1) * smoothstep(R, R + .25, d) * max(.28 * Q.z, 1.2 * REL);
    if (kind == 2) c += C1 * .5 * exp(-sq((fract(d * 3.2 - F * .05) - .5) * 7.)) * exp(-d * 1.4) * step(R, d);                                 // rings of heat
    float slat = mix(1., smoothstep(.15, .3, .5 + .5 * sin(p.y * 62. + F * .5) + up * 2.2 + .25), V.z);
    c = mix(c, mix(Q.y > 1.5 ? vec3(.95, .86, .74) : V.y > .6 ? vec3(1., .5, .22) : vec3(1., .78, .42), vec3(1., .42, .2), clamp(TEN - up * 1.2 * V.x, 0., 1.)), smoothstep(R, R - .008, d) * slat);
    for (int i = 0; i < 5; i++) { float f = float(i), y = .1 - .115 * f - .12 * OPN + .07 * TEN + (kind == 3 ? .012 : .05 + .05 * V.y) * (1. - .4 * OPN + .5 * TEN) * sin(p.x * (1.7 + .6 * f) * (1. + .5 * TEN) + F * (.12 + .07 * f) + f * 1.9) + (kind == 3 ? .004 : .022) * sin(p.x * 5.7 - F * (.1 + .05 * f));
      c = mix(c, mix(C2 * .75, C3 * .45, f * .22) * (1. + .5 * REL) * (1. + .25 * sin((p.y - y) * 90.) * V.z) * (1. - .35 * OPN), smoothstep(.006, -.006, p.y - y)); c += C1 * exp(-abs(p.y - y) * 70.) * (.5 + .5 * TEN + .3 * REL - .2 * OPN); }
    if (kind == 3) c += mix(C1, vec3(1., .8, .5), .5) * smoothstep(.05, -.1, p.y) * exp(-sq((p.x - s0.x) / (.12 - p.y * .35))) * smoothstep(.1, .9, .5 + .5 * sin(p.y * 110. + sin(p.x * 9. + F) * 2. + F * 1.4)) * .8;   // a calm sea, with the sun on it
    for (int i = 0; i < 9; i++) { float f = float(i); vec2 e = vec2(fract(f * .379 + F * (.011 + .004 * mod(f, 3.))) * 2.6 - 1.3, fract(f * .618 + F * .035) * 1.05 - .42); c += C1 * .00035 * (1. + REL) / (dot(p - e, p - e) + .00012); }
  } else if (sc == 3) {                       // white light bars, one in red. Break: a few thin ones. Build: they crowd in and turn red. Drop: full height, wide, white
    vec2 q = kind == 1 ? vec2(p.x, p.y - .5 * abs(p.x) + .2) : kind == 2 ? rot(.6 * sign(V.w - .5)) * p : kind == 3 ? vec2((p.y - .1) * 1.25, p.x * .42 + .1) : p;
    float n = 8. + 3. * Q.y, x = q.x * n * zm + sin(F * .09) * 2., id = floor(x), fx = abs(fract(x) - .5), h = h12(vec2(id, 3.));
    float live = smoothstep(.0, .12, h - .2 - .52 * OPN), hl = mix(.05 + .62 * vn(vec2(id * .31 + F * .24, F * .17 + V.x * 4.)), .85, max(REL * .9, TEN * TEN * .6)), up = .06 + .22 * (V.y - .5) + .12 * sin(id * .45 + F * .3) * (1. - REL);
    float w = .17 + .07 * REL - .09 * OPN, on = smoothstep(.02, -.02, abs(q.y - up) - hl) * smoothstep(w + .03, w - .03, fx), glo = smoothstep(.16, -.05, abs(q.y - up) - hl) * smoothstep(.5, .1, fx);
    float lv = .25 + .75 * vn(vec2(id * .7 - F * .35, 3.)), red = max(smoothstep(.12, 0., abs(fract(F * .035 + .5 * V.z) * 34. - 17. - id) - .6), smoothstep(0., .1, TEN * TEN * .8 - fract(h * 7.)));
    vec3 b = mix(C1, C2, red); lv = mix(lv, .65, .6 * REL) * live; c = b * (on * lv + glo * (.16 + .1 * REL) * lv);
    c += C3 * .5 * exp(-sq((p.y - .1 - .42 * sin(F * .21)) * 34.)) + C3 * .35 * exp(-sq((p.x - 1.1 * sin(F * .13)) * 22.));
    float e = length(p - vec2(0., .08)) - .56 - .25 * REL; c = mix(c, c * .12 * smoothstep(-.5, 0., e) + (C1 * exp(-abs(e) * 90.) + C2 * .5 * exp(-abs(e) * 16.)), Q.z * smoothstep(.012, -.012, e)) + Q.z * (C1 * exp(-abs(e) * 90.) + C2 * .35 * exp(-abs(e) * 14.)) * step(0., e);   // the second motif: an eclipse
  } else if (sc == 4) {                       // a red tunnel. Break: wide and nearly bare. Build: long and narrow, with the light coming. Drop: bright panels rush out
    vec2 q = p - vec2(.2 * sin(F * .17), .06 * cos(F * .13)); float rr = length(q), an = atan(q.y, q.x) + F * .04, n = 8. + 4. * Q.y;
    float g = kind == 0 ? mix(1., ngon(an, 6.), V.x) : kind == 1 ? 1. : kind == 2 ? ngon(an, 4.) : ngon(an, 8.), z = .42 * mix(1.2, .85, Q.x) * (1. + .16 * TEN - .08 * REL) * g / max(rr, .02);
    float u = (an + (.9 * (V.y - .5) + 1.2 * TEN * TEN) * log(max(rr, .02))) * n / (2. * PI), fade = smoothstep(.05, .3, rr); vec2 gr = vec2(u, (z * (1. - .18 * OPN) + F * .29) * mix(1.3, 2., V.z)), gi = vec2(mod(floor(gr.x), n), mod(floor(gr.y), 64.)), gf = abs(fract(gr) - .5);
    float w = max(smoothstep(.4, .48, gf.x) * (1. - .7 * OPN), smoothstep(.4, .48, gf.y)), hc = h12(gi), on = pow(.5 + .5 * sin(hc * 40. + F * .9), 6. - 4.5 * REL) * (1. - .9 * OPN), near = 1. - .65 * smoothstep(.3, .9, rr);   // (near: a panel going by at the wall's edge is large, and must not flash)
    c = (C1 * w * (1.15 + .15 * REL - .2 * OPN) * (.4 + .6 * near) + mix(C3, C1, h12(gi + 7.)) * on * .8 * (1. - w) * near + C2 * smoothstep(.93 - .25 * REL, 1., h12(gi + 3.)) * (1. - w) * near * (.3 + .5 * on) * (1. - OPN)) * fade;
    c += C2 * Q.z * smoothstep(.06, .0, abs(gf.x - .25)) * smoothstep(.35, .0, abs(fract(gr.y * .25 + h12(vec2(gi.x, 5.)) - F * .12) - .5)) * fade * .9;   // the second motif: lights running down the walls
    c += (C1 * exp(-rr * rr * (30. - 22. * max(TEN, REL))) + C2 * TEN * TEN * exp(-rr * rr * 26.)) * .9;
  } else if (sc == 5) {                       // floating pop-art blobs. Break: a few big slow ones. Build: they gather round the DJ. Drop: a crowd, and the ground changes colour
    float s = 0.; for (int i = 0; i < 8; i++) { float f = float(i), g = F * .16 + f * .785; vec2 m = vec2(1.15 * sin(F * (.1 + .017 * f) + f * 2.1 + V.x * 2.), .1 + .42 * cos(F * (.13 + .013 * f) + f * 1.37)); m = mix(m, vec2(.5, .42) * vec2(cos(g), sin(g)) + vec2(0., .1), .85 * TEN) * (1. + .12 * REL);
      s += (.008 + .006 * Q.x + .007 * mod(f, 3.)) * (1. + .5 * REL - .35 * TEN) * mix(1., i < 3 ? 2.2 : .0, OPN) / (dot(p - m, p - m) + .002); }
    int pal = int(Q.y + .5); vec3 bg = pal == 1 ? C1 * vec3(.8, .6, 1.1) : pal == 2 ? C2 * vec3(1.25, .7, .55) : C3, b1 = pal == 1 ? C2 : pal == 2 ? C3 : C1, b2 = pal == 1 ? C3 : pal == 2 ? C1 : C2;
    vec2 k = p * zm * 7. + vec2(F * .22, F * .12); float e = .05, chk = kind == 1 ? sin((k.x + k.y) * 2.2) : kind == 2 ? .3 - length(fract(k * .8) - .5) : kind == 3 ? sin(k.y * 2.6 + 1.2 * sin(k.x * .8)) : sin(k.x * PI) * sin(k.y * PI);
    chk = smoothstep(-.08, .08, chk * (kind == 2 ? 3. : 1.)); c = mix(bg * .4, bg * .62, chk * (1. - .6 * OPN)) * (1. + .75 * REL);
    c = mix(c, b1 * .85, smoothstep(.75 - e, .75 + e, s)); c = mix(c, b2 * .9, smoothstep(1.25 - e, 1.25 + e, s)); c = mix(c, mix(vec3(1., .97, .93), bg, .35 * V.w) * .85, smoothstep(2.2 - e, 2.2 + e, s));
    c = mix(c, b1 * .25, smoothstep(.09, .04, abs(s - .75)) + smoothstep(.1, .04, abs(s - 1.25))); vec2 dt = fract(p * 22.) - .5; c = mix(c, b1 * .65, smoothstep(.2, .12, length(dt)) * smoothstep(1.35, 1.6, s) * (1. - smoothstep(2., 2.2, s)) * max(V.y, REL));
    c = mix(c, b2 * .8, Q.z * smoothstep(.1, .04, abs(s - .5 + .06 * sin(F * .3))));                                                            // the second motif: an outline floating round them
  } else if (sc == 6) {                       // lasers, stars and northern lights. Break: the sky alone. Build: the beams close to one point. Drop: they fan out over a bright sky
    for (int i = 0; i < 4; i++) { float z = fract(F * .05 + float(i) * .25); vec2 q = p * mix(9., .8, z) + float(i) * 7.3, id = floor(q), f = fract(q) - .5 - (vec2(h12(id), h12(id + 5.)) - .5) * .7; c += mix(C2, vec3(1.), .5) * smoothstep(.04 + .03 * OPN, .0, length(f)) * step(.35, h12(id + 9.)) * sin(z * PI) * .9; }
    float band = .1 + .05 * Q.y; for (int i = 0; i < 3; i++) { float f = float(i), y = .02 + .12 * V.z + band * f + .1 * sin(p.x * (1.6 + .5 * f) + F * (.2 + .05 * f) + f * 2.) + .05 * V.x * sin(p.x * 5. - F * .35) - .1 * OPN, h = p.y - y;
      float ray_ = .55 + .45 * vn(vec2(p.x * 16. + F * .3 * (f - 1.), f * 9. + F * .12)); c += (i == 0 ? C1 : i == 1 ? C3 : C2) * (h > 0. ? exp(-h * (7. - 3.5 * OPN - 2. * REL)) : exp(h * 40.)) * ray_ * (.5 + .35 * OPN + .45 * REL - .3 * TEN); }
    float lv = (1. - .88 * OPN) * (1. + .35 * REL);
    for (int i = 0; i < 14; i++) { float f = float(i), m = mod(f, 7.), sd = i < 7 ? -1. : 1.; vec2 o_ = kind == 1 ? vec2(sd * 1.28, .62) : kind == 2 ? vec2((f - 6.5) * .19, -.42) : vec2(sd * 1.28, kind == 3 ? .16 : -.34);
      float an = (.15 + .17 * m) * (.75 + .35 * sin(F * .23 + V.y * 3.)) + .12 * sin(F * .37 + f); an = mix(an * (1. + .25 * REL), .42, .85 * TEN); vec2 d = kind == 1 ? vec2(-sd * cos(an), -sin(an)) : kind == 2 ? vec2(sin(.1 * (f - 6.5) * (1. - 2.2 * TEN) + .3 * sin(F * .23 + V.y * 3.) * (1. - TEN)), 1.) : vec2(-sd * cos(an), sin(kind == 3 ? an * 1.7 - 1. : an)); vec2 q = p - o_;
      float al = dot(q, d), ac = abs(q.x * d.y - q.y * d.x); if (al > 0.) c += (mod(f, 2.) < 1. ? C2 : C1) * (exp(-ac * (260. - 120. * REL)) * .9 + exp(-ac * 34.) * (.12 + .06 * REL)) * exp(-al * .55) * lv; }
    float e = length(p - vec2(.5 * (V.w - .5), -2.5)) - 2.42; c = mix(c, C1 * .05, Q.z * smoothstep(.004, -.004, e)) + Q.z * (C2 * .9 * exp(-abs(e) * 60.) + C1 * .5 * exp(-max(e, 0.) * 9.) * step(0., e));   // the second motif: a planet's rim
  } else if (sc == 7) {                       // a folding kaleidoscope. Break: big soft shapes. Build: it folds smaller and spins up. Drop: open, with every colour alight
    float r = length(p), a = atan(p.y, p.x), n = PI / (4. + 2. * Q.y), an = abs(mod(a + F * .06, 2. * n) - n); vec2 q = r * vec2(cos(an), sin(an)) * (1.5 + .35 * sin(F * .07)) * zm * (1. - .35 * OPN) + vec2(.12 * sin(F * .11), .1 * cos(F * .09)); vec3 ac = vec3(0.);
    int its = kind == 1 ? 4 : kind == 2 ? 5 : 6; for (int i = 0; i < 6; i++) { if (i >= its) break; q = abs(q) / clamp(dot(q, q), .12, 4.) - vec2(.72 + .16 * V.x + .05 * sin(F * .13), .42 + .18 * V.y + .05 * cos(F * .1)); float l = length(q), g = exp(-(5. - 2.5 * OPN + 3. * V.z) * abs(l - .55 - .2 * sin(F * .17 + float(i)))); ac += g * (i % 3 == 0 ? vec3(1., .1, .1) : i % 3 == 1 ? vec3(.1, 1., .1) : vec3(.1, .1, 1.)); }
    if (V.w > .5) ac = ac.yzx; float pk = max(ac.x, max(ac.y, ac.z)); ac = ac * ac * ac; c = (C1 * ac.x + C2 * ac.y + C3 * ac.z) / (ac.x + ac.y + ac.z + .02) * pow(smoothstep(.15, 1.5, pk), 1.6 - .5 * REL) * (1.15 - .4 * OPN) * (.72 + .28 * sin(r * (9. + 9. * TEN) - F * .7));   // the strongest colour wins: mixed, they go muddy
    c += Q.z * mix(C2, C3, .5 + .5 * sin(F * .1)) * .7 * exp(-sq((r - .72 - .06 * cos((a + F * .06) * PI / n)) * 30.));                               // the second motif: a scalloped ring
  } else if (sc == 8) {                       // a tribal mandala, its rings turning against each other. Break: only its outlines. Build: tighter rings, faster. Drop: big petals, all filled
    float r = length(p), a = atan(p.y, p.x), w = r * (5.2 + 2.6 * Q.x) * (1. + .45 * TEN - .25 * REL) - F * .16, j = floor(w), f = fract(w), n = (kind == 1 ? 6. : kind == 2 ? 10. : kind == 3 ? 12. : 8.) + 4. * mod(j, 2. + Q.y), dr = mod(j, 2.) * 2. - 1., u = a * n / (2. * PI) + dr * F * .16, tri = 1. - 2. * abs(fract(u) - .5); int k = int(mod(j, 3.));
    vec3 m = k == 0 ? C1 : k == 1 ? C2 : C3; float aa = .06 + .05 / max(r * 6., .3), pet = sqrt(max(0., tri)) * .86, s1 = k == 1 ? tri - f : pet - f, s2 = k == 1 ? tri * .6 - f - .05 : pet * .55 - f, sh = smoothstep(-aa, aa, s1), in_ = smoothstep(-aa, aa, s2), line = smoothstep(.1, .02, abs(s1)) + .6 * smoothstep(.08, .02, abs(s2));
    float fill = 1. - OPN; c = m * (sh * .8 - in_ * mix(.55, .2, REL)) * fill + m * line * max(OPN * .9, .5 * V.z) + mix(C1, vec3(1.), .4) * smoothstep(.09, .02, abs(f - .97)) * (.6 - .35 * OPN) + C2 * .1 * fill; c += mix(C1, vec3(1.), .4) * in_ * .25 * REL;
    float dot_ = length(vec2((fract(u + .5) - .5) * r * 2. * PI / n * 6.4, f - .78)); c += C3 * smoothstep(.1, .05, dot_) * .8 * fill; c *= smoothstep(.02, .16, r); c += C1 * exp(-r * r * 40.);
    float sp = pow(.5 + .5 * cos(a * 24. + F * .1), 8.); c = mix(c, c * .35 + C1 * sp * .8, Q.z * smoothstep(.78, .84, r - .2 * REL) * (1. - .5 * OPN));                    // the second motif: a corona beyond the rings
  } else {                                    // a wall of mismatched tiles. Break: most go dark. Build: they shrink and turn over faster. Drop: big ones, all lit
    vec2 q = kind == 1 ? rot(PI / 4.) * p : kind == 2 ? vec2(p.x, p.y + .18 * sin(p.x * 2.5 + F * .1)) : p; float sz = kind == 3 ? 4.2 : 4.8 + 1.1 * Q.y;
    vec2 g = vec2(q.x * sz + 40., q.y * sz + 10.); float row = floor(g.y); g.x += F * .16 * (h12(vec2(row, 4.)) - .5) * 4.; vec2 id = floor(g); float big = step(1. - .3 * Q.z - .25 * REL, h12(floor(id * .5) + 31.)); if (big > .5) { g *= .5; id = floor(g) + 71.; }   // the second motif: some tiles take the place of four
    vec2 f = fract(g) - .5; float tt = F * .12 + h12(id) * 7., st = floor(tt), bl = smoothstep(.0, .18, fract(tt)), cnt = 1. + floor(V.x * 2.);
    for (int i = 0; i < 2; i++) { vec2 s_ = id + (st + float(i) - 1.) * vec2(3.7, 1.9); float h = h12(s_), ty = fract(h12(s_ + 2.) * mix(1., .55, V.y) + V.z), s; vec3 A = h < .33 ? C1 : h < .66 ? C2 : C3, B = h < .33 ? C2 * .25 : h < .66 ? C3 * .3 : mix(vec3(.95), C1, V.w);
      if (ty < .2) s = smoothstep(.36, .33, length(f)); else if (ty < .4) s = smoothstep(-.1, .1, sin((f.x + f.y) * 12.566 * cnt + F * .8)); else if (ty < .55) s = smoothstep(-.1, .1, sin(f.x * 12.566 * cnt) * sin(f.y * 12.566 * cnt)); else if (ty < .7) s = smoothstep(-.1, .1, sin(length(f) * 34. - F * 1.1)); else if (ty < .85) s = smoothstep(-.02, .02, f.y - f.x); else s = .12;
      c = mix(c, mix(B, A, s) * .8, i == 0 ? 1. : bl); }
    float lit = h12(id + 13.), dark = max(OPN * .85, TEN * .75) ; c *= smoothstep(.5, .47, max(abs(f.x), abs(f.y))) * mix(1., .1, smoothstep(0., .1, dark - lit));
  }
  return c;
}
void main(){
  vec2 fc = gl_FragCoord.xy / K, px = vec2(fc.x, CH - fc.y); float e = 1. / K.x;
  vec3 col = vec3(6., 6., 10.) / 255.;
  // the LED wall: the plane z = -150 behind the DJ, x -260..260, y -60..150
  vec3 rd = ray(fc); vec3 w = CAM + rd * ((-150. - CAM.z) / rd.z);
  vec2 uv = vec2((w.x + 260.) / 520. - .5, (150. - w.y) / 210. - .6);
  float inside = smoothstep(.5, .49, abs(uv.x)) * smoothstep(-.61, -.6, uv.y) * smoothstep(.41, .4, uv.y);
  if (inside > 0.) {
    vec2 wp = vec2(uv.x * 2.476, -uv.y); vec3 k = vec3(0.);
    float m = 1.; if (FRONT < 1.) m = smoothstep(0., SOFT, FRONT * (1.3 + SOFT) - length(wp * vec2(.8, 1.)) - .12 * vn(wp * 3.));   // a new chapter grows over the last one from behind the DJ
    for (int i = 0; i < 2; i++) { float part = i == 0 ? 1. - m : m; if (part <= 0.) continue; V = DIAL[2 * i]; Q = DIAL[2 * i + 1]; k += stage(wp) * part; }
    k = max(mix(vec3(dot(k, vec3(.3, .59, .11))), k, mix(.75, 1.12, TONE)), 0.); k *= mix(mix(.35, 1., min(1., max(k.r, max(k.g, k.b)) * 1.3)) * 1.1, 1.04, TONE);   // dark, heavy records: deep blacks, less colour; melodic ones: fuller
    k *= LIFT * (1. + .55 * exp(-sq((wp.x * .85 + wp.y * .5 - SWEEP) * 2.6)));                      // a slow sweep of light crosses the wall every 8 bars
    k *= 1. - .65 * TEN * smoothstep(.4, 1.2, length(wp * vec2(.85, 1.2)));                         // a build: the light draws in on the DJ, until the drop gives the wall back
    k *= .45 + .55 * smoothstep(.12, .55, length((wp - vec2(0., .02)) * vec2(1., .8)));             // darker right behind the DJ, who stays the subject
    k *= .45 + .55 * smoothstep(.03, .14, px.y / CH);                                               // and along the top edge, where the DJ's name is written
    k += mix(C1, C2, .3) * .4 * TEN * TEN * exp(-sq(length(wp - vec2(0., .1)) * 2.2)) * LIFT;
    float hr = length(wp - vec2(0., .1)); k += mix(C1, vec3(1.), .35) * (HIT.z * .9 * exp(-sq((hr - HIT.y) * 9.)) + .55 * HIT.x * HIT.x * exp(-hr * hr * 3.));   // a drop bursts from behind the DJ and runs out over the wall
    col = mix(col, k / (1. + (.35 + .25 * REL) * max(k.r, max(k.g, k.b))), .92 * inside);
  }
  // haze around the DJ
  col += HAZE * (1. - smoothstep(0., 1., length(px - HZ) / LEN));
  // beams from the rig: soft-edged cones, brightest at the source
  for (int i = 0; i < 6; i++) {
    vec2 q = px - vec2(BEAMS[i].x, RIGY), dir = vec2(sin(BEAMS[i].y), cos(BEAMS[i].y));
    float along = dot(q, dir), across = abs(q.x * dir.y - q.y * dir.x), wd = along * .07 + 2. * U;
    if (along > 0.) col += BEAMC[i].rgb * BEAMS[i].z * exp(-across * across / (wd * wd) * 1.6) * max(0., 1. - along / BL);
  }
  // the rig: a dark bar and six lamps
  col = mix(col, vec3(11., 11., 16.) / 255., smoothstep(6. * U + e, 6. * U, abs(px.y - RIGY + 4. * U)));
  for (int i = 0; i < 6; i++) { float d = length(px - vec2(BEAMS[i].x, RIGY)); col = mix(col, LAMP, smoothstep(3.5 * U + e, 3.5 * U - e, d)); col += LAMP * .25 * exp(-d * d / (100. * U * U)); }
  o = vec4(col + dither(fc), 1.);
}`;

const FIG = `#version 300 es
precision highp float;
${CAMERA}
uniform vec3 SH0, SH1, EL0, EL1, WR0, WR1, NK, HD, HIP, CU0, CU1, CA0, CA1, HL0;
uniform mat3 HR, HM0, HM1; uniform vec4 BD[8];   // BD: points along the headband
uniform vec4 FC0, FC1, FACE, BODY, LOOK, BOUND; uniform vec2 TH0, TH1, GAZE, ARMS; uniform vec3 HEADR;
uniform vec4 FEAT, MARK, SW; uniform float LEN, CHAIN;   // SW: how the ends of long hair hang: sideways, back, then the turn at the head and at the ends
float n1(float x){ float i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(h12(vec2(i, 1.)), h12(vec2(i + 1., 1.)), f); }
// FEAT: jaw, nose, eyes, top; MARK: moustache, grey, freckles, -
uniform vec3 SKIN, HAIRC, SHIRT, TRIM, LIPC, IRIS, RIM; uniform float GLOW, HS;   // HS: hand length / 12.2 cm, the hand below's own
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
int gM;   // material of the nearest part: low 3 bits the material, then the arm (1 left, 2 right)
float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
float smax(float a, float b, float k){ return -smin(-a, -b, k); }
#define CUT .46   /* where the sleeve ends */
#define SUN(d, e, k, m) { float e_ = (e); if (e_ < d) gM = (m); d = smin(d, e_, k); }
#define UNI(d, e, m) { float e_ = (e); if (e_ < d) { gM = (m); d = e_; } }
float sdCap(vec3 p, vec3 a, vec3 b, float r){ vec3 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0., 1.)) - r; }
float sdRC(vec3 p, vec3 a, vec3 b, float r1, float r2){   // round cone (iq)
  vec3 ba = b - a; float l2 = dot(ba, ba), rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1. / l2;
  vec3 pa = p - a; float y = dot(pa, ba), z = y - l2; vec3 xv = pa * l2 - ba * y; float x2 = dot(xv, xv), y2 = y * y * l2, z2 = z * z * l2, k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
float sdEll(vec3 p, vec3 r){ float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.) / max(k1, 1e-4); }
float sdRBox(vec3 p, vec3 b, float r){ vec3 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float sdRect(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }

// a finger in hand space (x along the hand, y towards the thumb, z out of the back): two bones curling towards the palm
float digit(vec3 q, vec3 k, float ang, float c, vec2 l, float r){
  vec3 d0 = vec3(cos(ang), sin(ang), 0.);
  float a1 = c * 1.15, a2 = c * 1.65;
  vec3 m = k + (d0 * cos(a1) - vec3(0, 0, sin(a1))) * l.x;
  return min(sdRC(q, k, m, r, r * .9), sdRC(q, m, m + (d0 * cos(a1 + a2) - vec3(0, 0, sin(a1 + a2))) * l.y, r * .9, r * .76));
}
float hand(vec3 q, vec4 cu, vec2 th){
  float d = sdRBox(q - vec3(3.4, -.1, 0.), vec3(3.2, 3., .95), .95), s = th.y;
  float f = digit(q, vec3(6.4, 2.2, .1), .1 * s + .03, cu.x, vec2(2.6, 2.3), .74);
  f = min(f, digit(q, vec3(6.7, .74, .15), .02 * s, cu.y, vec2(2.9, 2.5), .76));
  f = min(f, digit(q, vec3(6.5, -.74, .1), -.08 * s, cu.z, vec2(2.7, 2.3), .72));
  f = min(f, digit(q, vec3(6., -2.15, 0.), -.2 * s - .04, cu.w, vec2(2.1, 1.9), .64));
  vec3 tb = vec3(1.5, 2.5, -.5), t0 = normalize(mix(vec3(.6, .75, -.2), vec3(.72, -.2, -.66), th.x)), tm = tb + t0 * 3.;
  f = min(f, min(sdRC(q, tb, tm, 1.05, .82), sdRC(q, tm, tm + normalize(mix(t0, vec3(.3, -.8, -.5), th.x * .6)) * 2.5, .82, .68)));
  return smin(d, f, .75);
}
void arm(vec3 p, vec3 s, vec3 e, vec3 w, mat3 hm, vec4 cu, vec2 th, int sid, inout float d){
  vec3 hc = w + hm[0] * 5.5 * HS;
  if (min(min(sdCap(p, s, e, 7.), sdCap(p, e, w, 6.)), length(p - hc) - 9. * HS) > d + 3.) return;   // along both bones: a bound from shoulder to wrist cut off a bent elbow
  float ar = BODY.w;
  vec3 ax = normalize(e - s), se = mix(s, e, CUT), y = hm[1] * ar;
  // the forearm as two cones side by side (radius and ulna): 7.6 cm wide at the elbow, a 5.8 x 4 cm ellipse at the wrist
  float a = smin(sdRC(p, s, e, 4.2 * ar, 3.4 * ar), smin(sdRC(p, e + y * .4, w + y * .9, 3.4 * ar, 2. * ar), sdRC(p, e - y * .4, w - y * .9, 3.4 * ar, 2. * ar), 1.), 2.);
  if (length(p - hc) - 9. * HS < a + 2.) a = smin(a, hand((p - w) * hm / HS, cu, th) * HS, 1.2);
  if (FEAT.w == 3.) SUN(d, sdRC(p, s, mix(s, e, .55), 4.9 * ar, 3.76 * ar), 3., sid)             // a bare shoulder: the muscle runs out into the arm, no edge
  else SUN(d, smax(sdRC(p, s - ax * 1.5, se, 5. * ar, 4.6 * ar), dot(p - se, ax), .4), 3., sid + 1)   // the sleeve, blended into the shirt
  SUN(d, a, .45, sid)                                                                                // the arm out of it: a crisp hem
}
float lock(vec3 p, vec3 a, vec3 b, float r1, float r2){ vec3 s = vec3(1., 1., 2.6); return sdRC(a + (p - a) * s, a, a + (b - a) * s, r1, r2) / 2.6; }   // a flat lock of hair
// a point in the frame of the hanging hair: it leaves the head with the head's turn, and its ends follow later (y down from the head, z out of the back)
vec3 hang(vec3 p){
  float u = clamp((HD.y - 1. - p.y) / (10. + LEN), 0., 1.), an = mix(SW.z, SW.w, u * u * (3. - 2. * u)), c = cos(an), s = sin(an); vec3 q = p - HD - vec3(SW.x, 0., SW.y) * u * u;
  return vec3(c * q.x - s * q.z, q.y, s * q.x + c * q.z);
}
// the glasses stand apart from the body: main() lays them over it by how much of the pixel they cover, so that their thin edges don't crawl
float specs(vec3 p){
  vec3 h = (p - HD) * HR, hx = vec3(abs(h.x), h.yz), g = hx - vec3(3.25, 1.5, 9.); float w = LOOK.z > 1.5 ? .34 : .18, r = min(w, .2);
  vec2 q = vec2(abs(sdRect(g.xy, vec2(2.05, 1.5), .75)), abs(g.z)) - vec2(w, .24) + r;
  return min(min(max(q.x, q.y), 0.) + length(max(q, 0.)) - r, min(sdCap(h, vec3(-1.4, 2.1, 9.1), vec3(1.4, 2.1, 9.1), w * .9), sdCap(hx, vec3(5.3, 2., 8.9), vec3(HEADR.x + .1, 1.5, 1.), w * .85)));
}
float cup(vec3 p, vec3 c, vec3 a){ vec3 q = p - c; float y = dot(q, a); vec2 w = vec2(length(q - a * y) - 2.7, abs(y) - .95); return min(max(w.x, w.y), 0.) + length(max(w, 0.)) - .6; }
float map(vec3 p){
  gM = 1;
  // no early return out of map(): Apple's Metal compiler (macOS 26, M3) crashes on one, and Chrome then blocks WebGL for the site
  vec3 c = (SH0 + SH1) * .5;
  float d = sdCap(p, SH0, SH1, 4.9 * BODY.w);                                                     // torso: shoulders, chest, belly
  d = smin(d, sdEll(p - c - vec3(0., -11., .8), vec3(BODY.x * .9, 15., 8.8)), 6.);
  d = smin(d, sdEll(p - HIP - vec3(0., 9., .2), vec3(BODY.y * .8, 13., 7.5)), 7.);
  vec3 q = p - NK - vec3(0., -1.2, .4);
  d = smin(d, length(vec2(length(q.xz) - BODY.z - .9, q.y * 1.4)) - .55, .6);                      // collar
  SUN(d, sdCap(p, NK - vec3(0., 3., .5), HD + HR * vec3(0., -6.5, -1.2), BODY.z), 2.5, 0)        // neck
  if (FEAT.w == 2.) UNI(d, sdCap(p, NK - vec3(0., 3., .5), NK + vec3(0., 3.4, .9), BODY.z + .9), 1)  // a high collar
  int hs = int(LOOK.x + .5); bool lng = hs >= 2 && hs <= 4; float hr = 1e5;
  if (length(p - HD) - 18. < d + 3.) {
    vec3 h = (p - HD) * HR, hx = vec3(abs(h.x), h.yz);
    float bm = LOOK.w * (1. - smoothstep(-3.4, -1.2, h.y)) * smoothstep(-1., 4., h.z);
    vec3 hm_ = vec3(sqrt(h.x * h.x + 3.), h.yz);                                                    // mirrored like hx, but with no crease down the middle
    float skull = smin(sdEll(h - vec3(0., 1.2, -.9), vec3(HEADR.x, HEADR.y * .83, HEADR.z - .2)), sdEll(hm_ - vec3(HEADR.x * .42, 3.4, .9), vec3(HEADR.x * .52, 5.4, 6.9)), 2.5), hd = skull;   // the skull, squarer over the temples
    hd = smin(hd, sdEll(h - vec3(0., -3.7, 1.2), vec3(HEADR.x * .8 * FEAT.x + bm * .5, 6.6 + bm * .6, 7.6 + bm * .7)), 3.);
    hd = smin(hd, sdEll(hm_ - vec3(3.5 * FEAT.x, -6.4, 3.2), vec3(2.2, 2.4, 3.4)), 2.6);             // the corners of the jaw
    hd = smin(hd, sdEll(hx - vec3(4.3, -1.5, 5.6), vec3(1.9, 1.3, 1.9)), 1.6);                       // cheekbones
    hd = smin(hd, sdEll(h - vec3(0., -8.5, 6.3), vec3(2.3 * FEAT.x, 1.3, 1.5)), 2.);                              // chin
    hd = smax(hd, -sdEll(hx - vec3(3.05, 1.5, 9.4), vec3(2.2, 1.35, 1.5)), 1.1);                     // eye sockets
    hd = smin(hd, min(sdRC(h, vec3(0., 2.2, 7.8), vec3(0., -1.4, 9.3), .5, .82), sdEll(hx - vec3(.95 * FEAT.y, -1.7, 8.5), vec3(.75 * FEAT.y, .62, .9))), .7);   // nose: the bridge, the wings
    hd = smin(hd, sdEll(h - vec3(0., -5.35, 7.7), vec3(2.1, .95, 1.1)), .8);                        // lips
    hd = smin(hd, sdEll(hx - vec3(HEADR.x - .4, .1, -.7), vec3(1., 2.5, 1.7)), .9);                 // ears
    SUN(d, hd, 2.2, 0)
    UNI(d, length(hx - vec3(3.05, 1.5, 6.75)) - 1.62, 3)                                                // eyes
    if (hs > 0 && hs != 5) {                                                                                   // hair: a shell over the scalp above the hairline
      float fz = h.z / HEADR.z, th = lng ? 1.05 : hs == 6 ? 1.3 : .45 + 1.1 * smoothstep(4., 9., h.y) * smoothstep(-6., 5., h.z), sd = lng ? -2. : 1.2;
      float hl = fz >= 0. ? mix(sd, hs == 3 ? 4.25 + .12 * sin(h.x * 2.1 + .7) + .07 * sin(h.x * 5.3) - .012 * h.x * h.x : lng ? 8.3 - .1 * h.x * h.x - .12 * hx.x : 6.9 + .12 * sin(h.x * 4.7) * sin(h.x * 1.9 + 1.) + .9 * smoothstep(2., 5., hx.x) * step(hx.x, 6.5), smoothstep(.3, .8, fz)) : mix(sd, lng ? -8. : -5., smoothstep(.05, .7, -fz));
      if (lng) th *= mix(hs == 3 ? .5 : .12, 1., smoothstep(-.5, 5., h.y - hl));                      // it grows out of the scalp: thin at the hairline
      hr = smax(skull - th, hl - h.y, lng ? .4 : .7);
      float sid = hs == 3 ? mix(h.z, h.x, smoothstep(2., 6., h.z)) : .6 * h.y - .6 * h.z + .25 * abs(h.x);                      // which strand: a fringe falls forward, parted hair to the sides
      hr += (lng ? .04 * sin(sid * 2.3 + .6 * sin(h.y * .4)) + .16 * exp(-h.x * h.x * 4.) * smoothstep(5., 8., h.y) * (hs == 3 ? smoothstep(3., -2., h.z) : 1.) : hs == 6 ? .5 * sin(h.x * 2.2 + 1.3 * sin(h.z * 1.3)) * sin(h.y * 2.4 + 1.1 * sin(h.x * 1.1)) * sin(h.z * 2.5 + .7) : .07 * sin(atan(h.x, h.y) * 14.) * sin(h.z * 1.6 + h.x));   // strands and tufts
    }
  }
  if (lng && min(sdCap(p, HD - vec3(0., 2., 6.), HD - vec3(0., 11. + LEN, 6.5), 17.), sdCap(p, HD, HL0, 6.)) < d + 3.) {   // long hair: down behind the shoulders, so that it stays clear of the headphones
    vec3 q = hang(p); float u = clamp((-1. - q.y) / (10. + LEN), 0., 1.), sx = sign(q.x);
    float wv = .05 * sin(q.x * 2.3 + .5 * sin(q.y * .4)) + (hs == 4 ? .42 * sin(q.y * 1.15 + q.x * .45 + sx) * sin(q.y * .37 + 1. + sx * .6) : 0.);
    vec3 b = q - vec3(0., -5.5 - LEN * .5 + .35 * sin(q.x * .9 + 1.) * u * u, -6.3 + .022 * q.x * q.x);                      // it wraps round the neck, and its ends are uneven
    hr = smin(hr, sdRBox(b, vec3(HEADR.x + 1.5 - .7 * u * u, 5.5 + LEN * .5, 3. - 1.1 * u * u), 1.9) + wv, 3.5);
    vec3 e = HL0 + vec3(SW.x, 0., SW.y) * .6;
    hr = smin(hr, lock(p, HD + HR * vec3(-HEADR.x + .3, -.5, -2.), e, 3.2, .9) + wv, 3.);
    hr = smin(hr, lock(p, HD + HR * vec3(HEADR.x - .3, -.5, -2.), vec3(2. * NK.x - HL0.x + SW.x * .6, e.yz), 3.2, .9) + wv, 3.);
    hr = smax(hr, .5 - min(cup(p, CU0, CA0), cup(p, CU1, CA1)), .6);                               // and a cup at the ear presses it in
  }
  SUN(d, hr, .5, 2)
  if (length(p - NK) - 22. < d + 1.) {                                                              // headphones round the neck (or one cup at the ear)
    float hp = min(cup(p, CU0, CA0), cup(p, CU1, CA1));
    for (int i = 0; i < 7; i++) hp = min(hp, sdCap(p, BD[i].xyz, BD[i + 1].xyz, .75));
    UNI(d, hp, 4)
  }
  arm(p, SH0, EL0, WR0, HM0, FC0, TH0, 8, d);
  arm(p, SH1, EL1, WR1, HM1, FC1, TH1, 16, d);
  return d;
}
// map() inlines into every call site, so the normal and AO taps run in loops the compiler can't unroll (Z0 is 0 at run time):
// a quarter of the shader to compile, which keeps the GPU process well clear of its watchdog
vec3 nrm(vec3 p, float e){
  int Z0 = int(min(BOUND.w, 0.)); vec3 n = vec3(0.);
  for (int i = Z0; i < 4; i++) { vec3 k = 2. * vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) - 1.; n += k * map(p + k * e); }
  return normalize(n);
}
float occ(vec3 p, vec3 n){
  int Z0 = int(min(BOUND.w, 0.)); float o = 1.;
  for (int i = Z0; i < 2; i++) { float s = i == 0 ? .9 : 3., w = i == 0 ? .6 : .4; o *= clamp(1. - w + w * map(p + n * s) / s, 0., 1.); }
  return o;
}
void main(){
  vec2 fc = gl_FragCoord.xy / K; vec3 rd = normalize(ray(fc)); float px = PR.x * K.x;                  // px: rendered pixels per unit of slope
  vec3 oc = CAM - BOUND.xyz; float b = dot(oc, rd), disc = b * b - dot(oc, oc) + BOUND.w * BOUND.w;
  if (disc < 0.) discard;
  float t = max(-b - sqrt(disc), 0.), t1 = -b + sqrt(disc), best = 1e9, tb = t, gb = 1e9, gt = t; bool hit = false, gls = LOOK.z > .5;   // gb: how near the ray came to the glasses, in pixels, before it met anything else
  for (int i = 0; i < 120; i++) {
    float d = map(CAM + rd * t), r = d * px / t;                                                    // distance in pixels
    if (r < best) { best = r; tb = t; }
    if (r < .35) { hit = true; break; }
    d *= .9;
    if (gls) { float g = length(CAM + rd * t - HD) - 14.; if (g < 1.) { g = specs(CAM + rd * t); if (g * px / t < gb) { gb = g * px / t; gt = t; } if (gb < -.6) break; } d = min(d, max(abs(g) * .9, .5 * t / px)); }
    t += d; if (t > t1) break;
  }
  float a = hit ? 1. : 1. - smoothstep(0., 1.5, best);                                              // soft silhouette from the nearest miss
  float cov = clamp(.5 - gb, 0., 1.);
  if (max(a, cov) <= 0.) discard;
  vec3 p = CAM + rd * tb; map(p); int mt = gM, side = mt >> 3, base = mt & 7;
  if (gb < -.6) { tb = gt; a = 0.; }
  float pxc = tb / px;                                                                              // cm per pixel here
  vec3 n = nrm(p, max(.02, pxc * .6)), v = -rd, h = (p - HD) * HR, hx = vec3(abs(h.x), h.yz);
  vec3 alb = SHIRT, tg = vec3(0.); float strand = 0.; float spec = .06, shin = 10., sk = 0.;
  if (base == 0) {
    alb = SKIN; spec = .22; shin = 28.; sk = 1.;
    if (side == 0 && length(h) < 14.) {
      float aa = pxc * 1.2;
      float fz = h.z / HEADR.z, gr = mix(h12(floor(h.xy * 7.) + floor(h.z * 7.) * 17.), .5, smoothstep(.2, .8, pxc * 7.));                   // gr: single hairs
      if (int(LOOK.x + .5) == 5) {                                                                  // a shaved head: the shadow of the hair, its line square over the forehead
        float hl = fz >= 0. ? mix(.5, 6.7, smoothstep(.3, .8, fz)) : mix(.5, -5., smoothstep(.05, .7, -fz));
        alb = mix(alb, HAIRC, (.5 + .22 * gr) * smoothstep(hl - .5, hl + .7, h.y) * (1. - smoothstep(HEADR.x - .1, HEADR.x + .4, hx.x) * step(h.y, 2.8)));
      }
      if (h.z > 2.) {
        float bx = clamp((hx.x - 1.3) / 3.9, 0., 1.), by = 3.8 + .22 * (1. - bx) + FACE.z * .9 + .5 * sin(bx * 3.1416) * (1. - .3 * bx) - (FACE.z < 0. ? .35 * (1. - bx) : 0.);
        float bw = (HEADR.x < 8.25 ? .27 : .42) * (1. - .5 * bx);
        alb = mix(alb, HAIRC * .6, .9 * (1. - smoothstep(bw - aa, bw + aa, abs(h.y - by))) * smoothstep(1.1, 1.3, hx.x) * (1. - smoothstep(5., 5.3, hx.x)));
        float mx = h.x / 2.2, ln = -5.3 - .35 * FACE.x + .85 * FACE.x * mx * mx, sq = sqrt(max(0., 1. - mx * mx)), gh = .95 * smoothstep(.5, .85, FACE.x) * sq * (1. - smoothstep(0., .1, FACE.y));   // gh: a grin shows the teeth
        float lips = (1. - smoothstep(ln + .45 * sq - aa, ln + .45 * sq + aa, h.y)) * smoothstep(ln - gh - .62 * sq - aa, ln - gh - .62 * sq + aa, h.y) * step(abs(mx), 1.);
        float top = -3.3 + .8 * smoothstep(1.5, 4.5, hx.x);                                       // beard: cheeks, chin and moustache, not the neck
        float bd = LOOK.w * (1. - smoothstep(top - (LOOK.w < .7 ? 1.4 : .5), top + .35, h.y)) * (1. - smoothstep(HEADR.x * .8, HEADR.x * .92, hx.x)) * smoothstep(-10.8, -9.6, h.y);
        vec3 bc = mix(HAIRC * (.8 + .5 * gr), vec3(.5, .48, .46), MARK.y * (.12 + .2 * gr + .6 * smoothstep(-6., -8.5, h.y) * smoothstep(4.5, 1.5, hx.x)));   // greyest at the chin
        alb = mix(alb, bc, (LOOK.w < .7 ? bd * (.55 + .5 * gr) : min(1., bd * 1.4)) * (1. - lips));
        float ty = h.y - ln - 1.02 + .13 * h.x * h.x;                                              // a thin moustache, parted under the nose
        alb = mix(alb, HAIRC, MARK.x * .85 * (1. - smoothstep(.3 - aa, .3 + aa, abs(ty))) * smoothstep(.15, .5, hx.x) * (1. - smoothstep(2.3, 2.9, hx.x)));
        alb *= 1. - .3 * MARK.z * step(.8, h12(floor(h.xy * 3.1))) * smoothstep(5.8, 3.8, hx.x) * smoothstep(1.9, 1.1, abs(h.y + .6));   // freckles
        alb = mix(alb, LIPC, lips * (1. - bd * .7));
        alb = mix(alb, LIPC * .35, (1. - smoothstep(.07, .07 + aa, abs(h.y - ln))) * step(abs(mx), 1.));
        alb = mix(alb, vec3(.78, .75, .7), smoothstep(ln - gh - aa, ln - gh + aa, h.y) * (1. - smoothstep(ln - .06 - aa, ln - .06 + aa, h.y)) * step(.12, gh) * step(abs(mx), .93));
        vec2 mo = (h.xy - vec2(0., ln - .1 - FACE.y * .6)) / vec2(1.5 + .4 * FACE.x, .15 + 1.4 * FACE.y);
        if (FACE.y > .03) alb = mix(alb, vec3(.06, .015, .015), 1. - smoothstep(1. - aa * 2., 1. + aa * 2., length(mo)));
        sk = 1. - bd;
      }
    }
  } else if (base == 2) {                                                                          // hair: strands combed back (short) or falling (long)
    bool lg = LOOK.x > 1.5 && LOOK.x < 4.5; vec3 fl = lg ? (LOOK.x > 2.5 && LOOK.x < 3.5 ? 0. : 1.3 * clamp(h.x, -1., 1.)) * HR[0] - HR[1] : -HR[2], nh = abs(n * HR), q = lg ? hang(p) : h;
    float low = lg ? smoothstep(-1., -6., h.y) : 0.; fl = mix(fl, vec3(0., -1., 0.), low); tg = normalize(fl - n * dot(n, fl) + 1e-4);
    // which strand this is, in cm across the fall; the finest strands fade out before they are thinner than two pixels, or they would flicker
    float ix = lg ? mix(h.x, q.x, low) : atan(h.x, h.y + 3.) * 9., iz = lg ? mix(LOOK.x > 2.5 && LOOK.x < 3.5 ? h.z + .3 * h.y : .6 * h.y - .6 * h.z + .25 * hx.x, q.z, low) : ix, wx = (LOOK.x > 2.5 && LOOK.x < 3.5 ? 1. : low) * smoothstep(.35, .65, (nh.z + (LOOK.x > 2.5 && LOOK.x < 3.5 ? nh.y : 0.)) / (nh.x + nh.y + nh.z)), wob = .25 * sin(h.y * .6);
    float s1 = mix(n1(iz * 2.2 + wob), n1(ix * 2.2 + wob + 50.), wx) - .5, s2 = (mix(n1(iz * 4.6 + wob), n1(ix * 4.6 + wob + 90.), wx) - .5) * (1. - smoothstep(.25, .6, pxc * 4.6))
      + .7 * (mix(n1(iz * 11. + wob), n1(ix * 11. + wob + 20.), wx) - .5) * (1. - smoothstep(.25, .6, pxc * 11.));
    alb = HAIRC * (LOOK.x > 5.5 ? .92 + .25 * s1 : .92 + .45 * s1 + .75 * s2); strand = LOOK.x > 5.5 ? 0. : s1 + s2; spec = .02; shin = 8.;
    if (lg) alb *= mix(1., .72, low * smoothstep(-2., -9., q.z - 2.2));                             // darker deep behind the neck
  }
  else if (base == 3) {                                                                             // eye: lids, iris and pupil painted on the ball
    float sx = sign(h.x); vec3 e = (h - vec3(sx * 3.05, 1.5, 6.75)) / 1.62;
    float ca = dot(normalize(e), normalize(vec3(GAZE.x * .32 - sx * .04, -GAZE.y * .28 + .04, 1.)));
    alb = mix(vec3(.78, .76, .72), IRIS, smoothstep(.885, .9, ca)); alb = mix(alb, vec3(.01), smoothstep(.972, .98, ca));
    float out_ = e.x * sx, up = mix(-.12, .5 - .24 * FEAT.z, 1. - FACE.w) - .35 * (out_ - .05) * (out_ - .05) + .22 * FEAT.z * out_, dn = -.42 + .12 * FEAT.z + .25 * out_ * out_;   // FEAT.z narrows the eye and lifts its outer corner
    float lid = max(smoothstep(up - .05, up + .05, e.y), 1. - smoothstep(dn - .05, dn + .05, e.y));
    alb = mix(alb, vec3(.03, .02, .02), (1. - smoothstep(.0, .16, abs(e.y - up))) * step(lid, .5));
    alb = mix(alb, SKIN * .86, lid); alb = mix(alb, vec3(.03, .02, .02), (1. - smoothstep(.04, HEADR.x < 8.25 ? .17 : .1, abs(e.y - up))) * .9);   // the lash line spec = lid > .5 ? .2 : 1.; shin = lid > .5 ? 28. : 140.; sk = lid;
  }
  else if (base == 4) { alb = vec3(.025); spec = .5; shin = 40.; }
  if (base == 1) {                                                                                  // clothes
    vec3 q = p - NK - vec3(0., -1.2, .4), s = side == 1 ? SH0 : SH1, e = side == 1 ? EL0 : EL1, ax = normalize(e - s), m = p - (SH0 + SH1) * .5;
    float tr = (1. - smoothstep(.5, .7, abs(length(q.xz) - BODY.z - .9))) * (1. - smoothstep(1., 1.4, abs(q.y))), aa = pxc * 1.2, front = step(0., q.z);
    if (side > 0) tr = max(tr, 1. - smoothstep(.45, .65, -dot(p - mix(s, e, CUT), ax)));              // trim on the collar and the sleeve hems
    vec2 u = side > 0 ? vec2(dot(p - s, ax), dot(p - s, normalize(cross(ax, vec3(0., 0., 1.))))) : m.xy;
    if (FEAT.w == 1.) {                                                                             // a loud holiday print
      float f = sin(u.x * .85 + 2. * sin(u.y * .42)) * sin(u.y * .8 + 1.7 * sin(u.x * .5)), f2 = sin(u.x * .6 + 4. + 1.5 * sin(u.y * .7)) * sin(u.y * .55 + 2.);
      alb = mix(alb, vec3(.05, .3, .28), smoothstep(.45, .45 + aa * .6, f2)); alb = mix(alb, vec3(.72, .2, .04), smoothstep(.4, .4 + aa * .6, f)); alb = mix(alb, vec3(.8, .68, .46), smoothstep(.72, .72 + aa * .6, f));
    }
    if (FEAT.w == 4.) {                                                                             // small black and cream chevrons
      float z = abs(fract(u.y * .6 + abs(fract(u.x * .5) - .5) * 1.1) - .5) * 2., w = clamp(aa * 1.2, .05, .6);
      alb = mix(alb, vec3(.02), .9 * (1. - smoothstep(.72 - w, .72 + w, z)));
    }
    alb = mix(alb, TRIM, tr);
    float open = FEAT.w == 4. && side == 0 ? (q.y + 13.) * .4 - abs(q.x) : FEAT.w == 3. ? max(side > 0 ? 9. : 7.2 - length(vec2(abs(m.x) - BODY.x * 1.02, (m.y + 1.5) * .75)), q.y + 7.5 - .1 * q.x * q.x) : -9.;   // skin: an open shirt, a vest
    if (front > .5 || FEAT.w == 3.) { float k = smoothstep(-aa, aa, open); alb = mix(alb, SKIN, k); spec = mix(spec, .22, k); shin = mix(shin, 28., k); sk = k; }
    if (FEAT.w == 2. && side == 0) alb = mix(alb, vec3(.35), front * (1. - smoothstep(.1, .1 + aa, abs(q.x))));   // the zip
    if (CHAIN > 0. && side == 0) { float k = front * (1. - smoothstep(.2, .2 + aa, abs(q.y + 10. - .17 * q.x * q.x))) * step(abs(q.x), 7.5) * (.6 + .4 * sin(q.x * 9.)); alb = mix(alb, vec3(.6), k); spec = mix(spec, 1.2, k); }
  }
  // light: the screens in front and a little below (key), the rig above (fill), two rims in the stage colour
  vec3 L1 = normalize(vec3(-.35, .45, 1.)), L2 = normalize(vec3(0., -.6, 1.)), L3 = normalize(vec3(.3, 1., -.1)), KEY = vec3(1., .95, .9) * .85, FILL = mix(vec3(1.), RIM, .6) * .22;
  float d1 = dot(n, L1), fr = pow(1. - max(dot(n, v), 0.), 3.);
  float ao = occ(p, n); if (gls) ao *= mix(.7, 1., smoothstep(0., 1.2, specs(p)));                   // the frames' shadow on the face
  vec3 col = alb * (KEY * mix(max(d1, 0.), max((d1 + .4) / 1.4, 0.), sk) + vec3(.6, .75, 1.) * .22 * max(dot(n, L2), 0.) + FILL * max(dot(n, L3), 0.) + RIM * .05 + .02) * ao;
  col += alb * vec3(1., .28, .16) * .16 * sk * (1. - smoothstep(0., .55, abs(d1)));                // warm light under the skin at the terminator
  col += KEY * spec * pow(max(dot(n, normalize(L1 + v)), 0.), shin) * (.4 + .6 * ao);
  if (base == 2) { float dull = int(LOOK.x + .5) == 6 ? .15 : .42; vec3 hv = normalize(L1 + v); float t1 = dot(tg, hv), t2 = dot(normalize(tg + n * (.25 + .35 * strand)), hv); dull *= 1. + .9 * strand;   // Kajiya-Kay: a white and a tinted band
    col += KEY * dull * (.12 * pow(1. - t1 * t1, 40.) + alb * 1.6 * pow(1. - t2 * t2, 12.)) * ao * max(d1 + .3, 0.); }
  col += RIM * (max(dot(n, normalize(vec3(-.75, .35, -.6))), 0.) + max(dot(n, normalize(vec3(.75, .35, -.6))), 0.) * .8 + .25) * fr * (.9 + GLOW) * (.5 + .5 * ao) * (base == 2 ? .6 + .8 * strand : 1.);
  col = mix(col, .8 + .2 * (1. - exp(-(col - .8) / .2)), step(.8, col));                         // roll off the highlights only: skin keeps its hue
  col = pow(col, vec3(1. / 2.2)) + dither(fc);
  o0 = vec4(col * a, a);
  o1 = o0 * (side == 1 ? ARMS.x : side == 2 ? ARMS.y : 0.);
  if (cov > 0.) {                                                                                  // the glasses over it: black, with one broad soft light
    vec3 gp = CAM + rd * gt, gn = vec3(0.); float e = max(.06, gt / px * 1.5); int Z0 = int(min(BOUND.w, 0.));
    for (int i = Z0; i < 4; i++) { vec3 k = 2. * vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) - 1.; gn += k * specs(gp + k * e); }
    gn = normalize(gn + 1e-5); float gl1 = max(dot(gn, normalize(L1 + v)), 0.);
    vec3 gc = pow(vec3(.012) + KEY * (.05 * gl1 * gl1 + .1 * pow(gl1, 14.)) + RIM * .02, vec3(1. / 2.2));
    o0 = mix(o0, vec4(gc, 1.), cov); o1 *= 1. - cov;
  }
}`;

const BLIT = `#version 300 es
precision highp float;
uniform sampler2D TX; out vec4 o;
float lu(vec4 c){ return dot(c.rgb, vec3(.3, .59, .11)) + c.a * .25; }
void main(){   // the figure is one ray a pixel: this smooths the steps where one part ends in front of another (FXAA, after Lottes)
  ivec2 i = ivec2(gl_FragCoord.xy); vec2 s = 1. / vec2(textureSize(TX, 0)), u = gl_FragCoord.xy * s; vec4 m = texelFetch(TX, i, 0);
  float a = lu(texture(TX, u - s * .5)), b = lu(texture(TX, u + s * vec2(.5, -.5))), c = lu(texture(TX, u + s * vec2(-.5, .5))), d = lu(texture(TX, u + s * .5)), l = lu(m), lo = min(l, min(min(a, b), min(c, d))), hi = max(l, max(max(a, b), max(c, d)));
  if (hi - lo < max(.03, hi * .1)) { o = m; return; }
  vec2 e = vec2((a + b) - (c + d), (a + c) - (b + d)); e.x = -e.x;
  e = clamp(e / (min(abs(e.x), abs(e.y)) + max((a + b + c + d) * .03, .008)), -6., 6.) * s;
  vec4 A = .5 * (texture(TX, u - e / 6.) + texture(TX, u + e / 6.)), B = A * .5 + .25 * (texture(TX, u - e * .5) + texture(TX, u + e * .5)); float k = lu(B);
  o = k < lo || k > hi ? A : B;
}`;

let gl = null, cv = null, tried = false, soon = 0, par = null, back, fig, blit, fbo, tx = [], K = [1, 1];
const gov = governor(2.5e6);                // calibration knob: the most figure pixels, where the browser can't time the GPU
export const gpu = { ms: 0, scale: 1 };     // GPU ms a frame, where the browser can tell, and the render scale
function program(fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p); return { p, loc: {} };
}
function set(pr, u) {
  for (const k in u) {
    const l = k in pr.loc ? pr.loc[k] : (pr.loc[k] = gl.getUniformLocation(pr.p, k)), v = u[k];
    if (!l) continue;
    if (typeof v === 'number') gl.uniform1f(l, v);
    else if (v.length === 9) gl.uniformMatrix3fv(l, false, v);
    else if (k.endsWith('[0]')) gl.uniform4fv(l, v);
    else [, , gl.uniform2fv, gl.uniform3fv, gl.uniform4fv][v.length].call(gl, l, v);
  }
}
// The WebGL canvas, or null where WebGL2 is missing (dj-booth.js then draws everything in 2D). The shaders are built beside
// the page, which can take a weak computer many seconds: until then undefined (draw nothing yet), and after 2 s null, at 10 pictures a second.
export function glCanvas() {
  if (tried) return !gl ? null : !soon || built() ? cv : gl && performance.now() - soon < 2000 ? undefined : null;
  tried = true; cv = document.createElement('canvas');
  gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  cv.addEventListener('webglcontextlost', () => { gl = null; pace.load = 0; pace.wait = false; });   // and stay in 2D: retrying a shader that took the GPU down would take every tab's WebGL down again
  par = gl.getExtension('KHR_parallel_shader_compile'); back = program(BACK); fig = program(FIG); blit = program(BLIT);
  soon = performance.now(); pace.wait = true; pace.load = 100; return glCanvas();
}
function built() {
  const all = [back, fig, blit]; if (par && !all.every(x => gl.getProgramParameter(x.p, par.COMPLETION_STATUS_KHR))) return false;
  soon = 0; pace.wait = false; pace.load = 0;
  for (const { p } of all) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('dj-booth-gl:', gl.getProgramInfoLog(p), ...gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s))); gl = null; return false; }
  fbo = gl.createFramebuffer(); tx = [gl.createTexture(), gl.createTexture()]; gov.init(gl); return true;
}
const scaled = r => { const x = Math.floor(r[0] * K[0]), y = Math.floor(r[1] * K[1]); return [x, y, Math.min(cv.width, Math.ceil((r[0] + r[2]) * K[0])) - x, Math.min(cv.height, Math.ceil((r[1] + r[3]) * K[1])) - y]; };   // a canvas rectangle, in rendered pixels
// Backdrop, then the whole figure inside rect ([x, y, w, h] in canvas pixels, y down), into the WebGL canvas.
export function drawScene(W, H, dpr, dt, cam, bu, fu, rect) {
  if (!gl) return false;  const k = gpu.scale = gov.scale(dt, rect[2] * rect[3], dpr), rw = Math.round(W * k), rh = Math.round(H * k); gpu.ms = gov.gpu();
  if (cv.width !== rw || cv.height !== rh) {
    cv.width = rw; cv.height = rh;
    for (const t of tx) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, rw, rh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx[0], 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, tx[1], 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  }
  K = [rw / W, rh / H]; cam = { ...cam, K }; const [x, y, w, h] = scaled(rect);
  gov.begin();
  gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, rw, rh); gl.useProgram(back.p); set(back, { ...cam, ...bu }); gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (w > 0 && h > 0) {
    gl.enable(gl.SCISSOR_TEST); gl.scissor(x, rh - y - h, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.useProgram(fig.p); set(fig, { ...cam, ...fu }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(blit.p); gl.bindTexture(gl.TEXTURE_2D, tx[0]); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
  }
  gov.end();
  return true;
}
// The arms alone, replacing the rect, drawn over the gear in the 2D context g.
export function drawArms(g, rect) {
  if (!gl) return;
  const [x, y, w, h] = scaled(rect);
  if (w <= 0 || h <= 0) return;
  gl.enable(gl.SCISSOR_TEST); gl.scissor(x, cv.height - y - h, w, h);
  gl.useProgram(blit.p); gl.bindTexture(gl.TEXTURE_2D, tx[1]); gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.disable(gl.SCISSOR_TEST);
  g.drawImage(cv, x, y, w, h, x / K[0], y / K[1], w / K[0], h / K[1]);
}
