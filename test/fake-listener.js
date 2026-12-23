// For playwright's addInitScript: replaces the webcam with a drawn face under our control, as a Full HD stream.
// window.__act = { smile, jaw (mouth open), lids (change, -1 = shut), away, nod (head sways with the beat: needs dj.html?debug) }. It blinks every 4 s.
(() => {
  const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const g = c.getContext('2d');
  window.__act = { smile: 0, jaw: 0, lids: 0, away: 0, nod: 0 }; const cur = { ...window.__act };
  const E = (x, y, rx, ry, f) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fillStyle = f; g.fill(); };
  const draw = () => {
    const t = performance.now() / 1000; for (const k in cur) cur[k] += (window.__act[k] - cur[k]) * 0.04;
    const blink = t % 4 < 0.16 ? 0.08 : 1, sway = Math.sin(t * 0.7) * 2;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#b9c2c4'; g.fillRect(0, 0, 1920, 1080); g.translate(960 + sway, 560); g.scale(2.6, 2.6);
    const bpm = window.__mtl?.eng?.beat().bpm; if (bpm) g.rotate(cur.nod * 0.09 * Math.sin(2 * Math.PI * bpm / 60 * t));
    g.fillStyle = '#39506b'; g.beginPath(); g.ellipse(0, 260, 190, 110, 0, 0, 7); g.fill(); g.fillStyle = '#c08a68'; g.fillRect(-42, 90, 84, 80); E(0, -42, 118, 140, '#2b211d');
    const skin = g.createRadialGradient(-20, -20, 20, 0, 0, 160); skin.addColorStop(0, '#e6b594'); skin.addColorStop(0.7, '#d09a77'); skin.addColorStop(1, '#a87252'); E(0, 0, 100, 132, skin);
    E(-101, 0, 12, 26, '#c08a68'); E(101, 0, 12, 26, '#c08a68'); g.fillStyle = '#2b211d'; g.beginPath(); g.ellipse(0, -100, 98, 46, 0, Math.PI, 0); g.fill();
    for (const d of [-1, 1]) {
      const h = 9.5 * blink * (1 + cur.lids) * (1 - 0.35 * cur.smile), x = d * 40 + cur.away * 9;
      E(d * 40, -18, 25, 15, '#b98463'); g.save(); g.beginPath(); g.ellipse(d * 40, -18, 20, h, 0, 0, 7); g.clip(); E(d * 40, -18, 22, 14, '#f7f3ee');
      E(x, -18, 8.8, 8.8, 'rgb(72,44,28)'); E(x, -18, 3.5, 3.5, 'rgb(58,36,24)'); E(x + 1, -19.5, 1.5, 1.5, '#e8eef2'); g.restore();
      g.strokeStyle = '#3a2418'; g.lineWidth = 2.5; g.beginPath(); g.ellipse(d * 40, -18, 21, h + 1, 0, Math.PI, 0); g.stroke();
      g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(d * 18, -42); g.quadraticCurveTo(d * 42, -54, d * 66, -40); g.stroke();
    }
    g.strokeStyle = '#a06c4e'; g.lineWidth = 4; g.beginPath(); g.moveTo(-8, -12); g.quadraticCurveTo(-13, 22, -17, 30); g.quadraticCurveTo(0, 42, 17, 30); g.stroke(); E(-8, 32, 4, 2.5, '#6d4330'); E(8, 32, 4, 2.5, '#6d4330');
    const w = 27 + 15 * cur.smile, up = 13 * cur.smile, open = 40 * cur.jaw; g.fillStyle = '#a84f4a'; g.beginPath(); g.moveTo(-w, 66 - up); g.quadraticCurveTo(0, 56 + up * 0.5, w, 66 - up); g.quadraticCurveTo(0, 84 + up + open, -w, 66 - up); g.fill();
    if (open > 4) { g.fillStyle = '#3a1512'; g.beginPath(); g.moveTo(-w * 0.8, 66 - up * 0.9); g.quadraticCurveTo(0, 62 + up * 0.5, w * 0.8, 66 - up * 0.9); g.quadraticCurveTo(0, 78 + up + open, -w * 0.8, 66 - up * 0.9); g.fill(); }
    g.strokeStyle = '#5e2522'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-w, 66 - up); g.quadraticCurveTo(0, 69 + up * 0.8, w, 66 - up); g.stroke();
  };
  setInterval(draw, 33); draw();
  navigator.mediaDevices.getUserMedia = async () => c.captureStream(30);
})();
