// The face model on a thread of its own: one look takes about 20 ms for one person and 35 for three, which on the page's thread made the
// picture stutter. In: { bmp, t }. Out: { t, faces }, see people.js.
import { FaceLandmarker, FilesetResolver } from '/mediapipe/vision_bundle.mjs';
import loader from '/mediapipe/wasm/vision_wasm_module_internal.js';
import { extract } from '/eyes.js';
import { MAX, EYE_IDS, LIP_IDS } from '/people.js';
try {
  const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm', true); self.ModuleFactory = loader;
  const eyes = await FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: '/face_landmarker.task', delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: MAX, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
  let last = 0;
  onmessage = ({ data: { bmp, t } }) => {
    const w = bmp.width, h = bmp.height, faces = [];
    try {
      const r = eyes.detectForVideo(bmp, last = Math.max(t, last + 1)), one = (l, i) => l?.[i] && [l[i]];
      r.faceLandmarks.forEach((lm, i) => {
        const s = extract({ faceLandmarks: [lm], faceBlendshapes: one(r.faceBlendshapes, i), facialTransformationMatrixes: one(r.facialTransformationMatrixes, i) }, t / 1000, w, h); if (!s) return;
        const pts = Object.fromEntries([...EYE_IDS, ...LIP_IDS].map(k => [k, [lm[k].x * w, lm[k].y * h]])), [a, b] = [pts[33], pts[263]];
        faces.push({ s, pts, at: { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, eye: Math.hypot(a[0] - b[0], a[1] - b[1]) } });
      });
    } catch (e) { console.warn('faces:', e.message); }
    bmp.close(); postMessage({ t, faces });
  };
  postMessage('ready');
} catch (e) { postMessage({ failed: e.message }); }
