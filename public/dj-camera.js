// The camera: optional, faces and hands as numbers only, nothing recorded. Two models read it, each on a thread of its own (faces-worker.js,
// hands-worker.js); who is who is in people.js, what the hands say in gestures.js. This file also paints the camera part of the side panel.
import { createGestures, oneEach } from '/gestures.js';
import { EYE_IDS, LIP_IDS, follow, ownerOf } from '/people.js';
import { baseline, rhythm, smileOf, SMALL_SMILE } from '/eyes.js';

const $ = id => document.getElementById(id), video = $('video'), pct = x => `${Math.round(x * 100)}%`;
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const FACE_GAP = 60, REST = 8;                                           // ms between two looks for faces; seconds of looking for a resting face
const HAND_GAP = { idle: 250, busy: 65 };                                // ms between two looks for hands; busy: a sign is being made, or the panel shows a hand

// on(): true while the readings count (a set plays and is not paused). beat(): { bpm, phase }. sign({ sign, both }): a hand sign was made.
// lost(): the camera went away by itself. pumped(): raised hands move on the beat. seeing(face): a reading in words.
export function createCamera({ on, beat, sign, pumped, seeing, lost }) {
  let stream = null, turn = 0, frame = 0, people = [], hands = [], signs = createGestures(), beating = false, pinned = null, painted = 0, worded = 0;
  let facer = null, faceBusy = false, faceAt = 0, signer = null, look = { at: 0, side: 0, busy: false, found: [[], []] };
  const shown = () => !$('panel').hidden && $('camPanel').open;

  async function open() {
    const mine = ++turn, deviceId = localStorage.camera && { deviceId: { ideal: localStorage.camera } };
    const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, ...deviceId }, audio: false });
    if (mine !== turn) return s.getTracks().forEach(t => t.stop());        // switched off, or the set ended, while the camera was starting
    stream = s; $('cam').hidden = false; video.srcObject = s; s.getVideoTracks()[0].onended = () => { close(); lost(); };
    await video.play().catch(e => { if (stream === s) throw e; }); if (stream !== s) return;   // (close() while it starts makes play() fail: that is no error)
    openFaces(); openHands(); frame = video.requestVideoFrameCallback(tick);
  }
  function close() {
    turn++; if (frame) video.cancelVideoFrameCallback(frame); frame = 0;
    stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; $('cam').hidden = true;
    facer?.terminate(); signer?.terminate(); facer = signer = null; signs = createGestures(); hands = []; look = { at: 0, side: 0, busy: false, found: [[], []] };
    $('camLive').hidden = true;
  }
  function tick() {
    if (!stream) return; frame = video.requestVideoFrameCallback(tick);
    if (!on() || !video.videoWidth) return; const now = performance.now(); lookForHands(now); lookForFaces(now);
  }

  // ---------- faces ----------
  function openFaces() {
    const w = facer = new Worker('/faces-worker.js', { type: 'module' }), off = why => { w.terminate(); if (facer !== w) return; facer = null; $('camState').textContent = 'Face reading did not start. Your keys still work.'; console.warn('no faces:', why); };
    faceBusy = true; w.onerror = e => off(e.message);
    w.onmessage = ({ data }) => { if (data.failed) return off(data.failed); faceBusy = false; if (data !== 'ready' && stream && on()) sawFaces(data); };
  }
  function lookForFaces(now) {
    if (!facer || faceBusy || now - faceAt < FACE_GAP) return; faceBusy = true; faceAt = now;
    createImageBitmap(video).then(bmp => facer ? facer.postMessage({ bmp, t: now }, [bmp]) : bmp.close(), () => { faceBusy = false; });
  }
  function sawFaces({ t, faces }) {
    t /= 1000; people = follow(people, faces, t);
    for (const p of people) {
      if (p.s) p.samples.push(p.s);
      if (!p.base && p.samples.length > 60 && p.samples.at(-1).t - p.samples[0].t > REST) p.base = baseline(p.samples);   // this person's resting face
      while (p.samples[0]?.t < t - 40) p.samples.shift();
    }
    paint();
  }

  // ---------- hands: the left and the right square of the picture in turn. Without this model the face and the keys still work. ----------
  function openHands() {
    const w = new Worker('/hands-worker.js', { type: 'module' }), off = why => { w.terminate(); if (signer === w) signer = null; console.warn('no hand signs:', why); }, mine = turn;
    w.onerror = e => off(e.message);
    w.onmessage = ({ data }) => { if (mine !== turn) return w.terminate(); if (data === 'ready') signer = w; else if (data.failed) off(data.failed); else { look.busy = false; if (stream) sawHands(data); } };
  }
  function lookForHands(now) {
    if (!signer || look.busy || now - look.at < (signs.sign || (hands.length && shown()) ? HAND_GAP.busy : HAND_GAP.idle)) return;
    look.busy = true; look.at = now; look.side ^= 1;
    const W = video.videoWidth, s = Math.min(W, video.videoHeight), side = look.side, x = side ? W - s : 0;
    createImageBitmap(video, x, 0, s, s, { resizeWidth: 640, resizeHeight: 640 }).then(bmp => signer ? signer.postMessage({ bmp, t: now, x, s, side }, [bmp]) : bmp.close(), () => { look.busy = false; });
  }
  function sawHands({ t, side, hands: seen }) {
    t /= 1000; look.found[side] = seen; look.found[1 - side].forEach(h => { h.old = true; });
    hands = oneEach(look.found.flat()); for (const h of hands) h.face = ownerOf(h, people, t)?.at ?? null;
    const g = signs.update(t, hands, video.videoHeight); if (!on()) return;
    if (g) { if (g.sign === 'hands_up') beating = false; sign(g); }
    if (signs.sign === 'hands_up' && !beating && signs.withBeat(beat().bpm) > 0.4) { beating = true; pumped(); }
  }

  // ---------- the panel: the live picture, close-ups and readings ----------
  const SIGNS = { thumb_up: 'thumb up', thumb_down: 'thumb down', horns: 'rock horns', hands_up: 'up high' };
  const smile = (s, p) => (p.base ? smileOf(s, p.base) : 0);
  const READS = [                                                          // [label, bar 0..1, words]
    ['Eyes open', (s, p) => p.base ? s.open / p.base.open / 1.5 : 0, (s, p) => p.base ? `${Math.round((s.open / p.base.open - 1) * 100)}%` : ''],
    ['Smile', (s, p) => smile(s, p) / 0.6, (s, p) => smile(s, p) > 0.25 ? 'yes' : smile(s, p) > SMALL_SMILE ? 'small' : ''],
    ['Looking away', s => s.gazeOff, () => ''],
    ['Hands', () => signs.sign ? 1 : hands.length ? 0.3 : 0, () => SIGNS[signs.sign] ?? (!signer ? 'off' : hands.length ? 'seen' : 'none')],
    ['With the beat', (s, p) => p.rhythm?.with_beat ?? 0, (s, p) => p.rhythm ? pct(p.rhythm.with_beat) : ''],
  ];
  $('reads').replaceChildren(...READS.map(([label]) => { const d = el('div', null, 'read'), t = el('div', null, 'track'); t.append(el('i')); d.append(el('span', label), t, el('output')); return d; }));

  function crop(cv, cx, cy, w, ids, who, dot = 3) {                        // a mirrored close-up of the video, with the tracked points
    const g = cv.getContext('2d'), h = w * cv.height / cv.width, k = cv.width / w;
    g.save(); g.translate(cv.width, 0); g.scale(-1, 1); g.drawImage(video, cx - w / 2, cy - h / 2, w, h, 0, 0, cv.width, cv.height);
    g.fillStyle = '#5fd0b0'; for (const p of who) for (const i of ids) g.fillRect((p.pts[i][0] - cx + w / 2) * k - dot / 2, (p.pts[i][1] - cy + h / 2) * k - dot / 2, dot, dot); g.restore();
  }
  // The fingers as lines, and above each hand what it says and whether that has counted yet.
  const FINGERS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
  function drawHands(cv, k) {
    const g = cv.getContext('2d'); g.lineWidth = 2; g.lineJoin = 'round'; g.font = '600 24px "Familjen Grotesk", system-ui, sans-serif'; g.textAlign = 'center';
    for (const { lm, sign: s } of hands) {
      const at = lm.map(([x, y]) => [cv.width - x * k, y * k]), col = s ? '#ffc93c' : '#eba06c'; g.strokeStyle = g.fillStyle = col;
      for (const f of FINGERS) { g.beginPath(); f.forEach((i, n) => (n ? g.lineTo(...at[i]) : g.moveTo(...at[i]))); g.stroke(); }
      const text = !s ? 'hand' : `${SIGNS[s]}: ${signs.sign === s && signs.counted ? 'got it' : 'hold it'}`, w = g.measureText(text).width + 20;
      const x = Math.max(w / 2, Math.min(cv.width - w / 2, at[9][0])), y = Math.max(34, Math.min(...at.map(q => q[1])) - 12);
      g.fillStyle = '#0b0b10d0'; g.beginPath(); g.roundRect(x - w / 2, y - 26, w, 36, 8); g.fill(); g.fillStyle = col; g.fillText(text, x, y);
    }
  }
  // Everybody in view in turn, 4 s each; a press on a number stays with that person, a second press goes on.
  function paint() {
    const now = performance.now(); if (!shown() || !stream || now - painted < 66) return; painted = now; $('camLive').hidden = false;
    const here = people.filter((p, i) => p.pts && (i === 0 || p.n > 15)), p = here.find(x => x.id === pinned) ?? here[Math.floor(now / 4000) % here.length], many = here.length > 1, box = $('whoSeen');
    const W = video.videoWidth, H = video.videoHeight, full = $('camFull'), k = full.width / W; crop(full, W / 2, H / 2, W, [...EYE_IDS, ...LIP_IDS], here, 2); drawHands(full, k);
    const ids = String(many ? here.map(x => x.id) : '');
    if (box.dataset.ids !== ids) {
      box.dataset.ids = ids; box.replaceChildren(...(many ? here : []).map(x => { const n = people.indexOf(x) + 1, b = el('button', n); b.ariaLabel = `Stay with person ${n}`; b.onclick = () => { pinned = pinned === x.id ? null : x.id; painted = 0; paint(); }; b.who = x; return b; }));
    }
    for (const b of box.children) { b.setAttribute('aria-pressed', b.who.id === pinned); b.classList.toggle('now', b.who === p); }
    $('camState').textContent = !p ? 'I can\'t see a face.' : `${many ? `Person ${people.indexOf(p) + 1} of ${here.length}. ` : ''}${p.base ? 'Reading.' : 'Getting to know the face, 8 seconds.'}`;
    if (!p) return;
    if (many) { const g = full.getContext('2d'), r = p.at.eye * 1.5; g.strokeStyle = '#eceaf2'; g.lineWidth = 3; g.beginPath(); g.roundRect(full.width - (p.at.x + r) * k, (p.at.y - r * 0.9) * k, 2 * r * k, 2.4 * r * k, 14); g.stroke(); }
    const P = i => p.pts[i], gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), [e1, e2, m1, m2] = [P(33), P(263), P(61), P(291)];
    crop($('zEyes'), (e1[0] + e2[0]) / 2, (e1[1] + e2[1]) / 2 - gap(e1, e2) * 0.08, gap(e1, e2) * 1.45, EYE_IDS, [p]);
    crop($('zMouth'), (m1[0] + m2[0]) / 2, (m1[1] + m2[1]) / 2, gap(m1, m2) * 1.9, LIP_IDS, [p]);
    const words = now - worded > 400; if (words) worded = now;            // the bars follow at once, the words 2 or 3 times a second: they can be read then
    [...$('reads').children].forEach((d, i) => { const [, bar, text] = READS[i]; d.querySelector('i').style.width = pct(Math.max(0, Math.min(1, bar(p.s, p)))); if (words) d.querySelector('output').textContent = text(p.s, p); });
    $('lastRead').textContent = p.face ? `Last 15 seconds: ${seeing(p.face)}` : '';
  }

  return {
    open, close,
    get live() { return !!stream; }, get people() { return people; },
    fresh() { people = []; pinned = null; },                               // a new set: everybody's resting face is learned again
    shift(ms) { for (const p of people) { p.at.t += ms / 1000; for (const s of p.samples) s.t += ms / 1000; } },   // a pause never happened
    rhythms(bpm) { const from = performance.now() / 1000 - 8; for (const p of people) p.rhythm = rhythm(p.samples.filter(x => x.t > from), bpm); },
  };
}
