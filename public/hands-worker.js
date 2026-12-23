// The hand model on a thread of its own: one look takes 20 to 50 ms, which on the page's thread would make the picture stutter.
// In: { bmp, t, x, s, side } = a square piece of the camera picture, s video pixels wide, starting at x. Out: { t, side, hands } in video pixels.
import { GestureRecognizer, FilesetResolver } from '/mediapipe/vision_bundle.mjs';
import loader from '/mediapipe/wasm/vision_wasm_module_internal.js';
const c = new OffscreenCanvas(640, 640), g = c.getContext('2d', { willReadFrequently: true });
try {
  const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm', true), make = () => (self.ModuleFactory = loader, GestureRecognizer.createFromOptions(files, { baseOptions: { modelAssetPath: '/gesture_recognizer.task', delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 2 }));   // MediaPipe throws its loader away after each use
  const eyes = [await make(), await make()];                          // one per side: each follows the hands in its own half. CPU: the graphics chip is busy with the visuals
  onmessage = ({ data: { bmp, t, x, s, side } }) => {
    g.drawImage(bmp, 0, 0, 640, 640); bmp.close(); let hands = [];
    try { const r = eyes[side].recognizeForVideo(c, t); hands = r.landmarks.map((lm, i) => ({ lm: lm.map(p => [x + p.x * s, p.y * s]), label: r.gestures[i]?.[0]?.categoryName, score: r.gestures[i]?.[0]?.score ?? 0 })); } catch (e) { console.warn('hands:', e.message); }
    postMessage({ t, side, hands });
  };
  postMessage('ready');
} catch (e) { postMessage({ failed: e.message }); }
