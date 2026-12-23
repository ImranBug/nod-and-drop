// Free runs of the server: Astra answers with canned text, and the home folder is an empty one with a made-up key, so the real keys are never opened.
//   PORT=5311 DATA_DIR=/tmp/x node --import ./test/stub-apis.mjs server.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const home = process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mtl-home-')), keys = process.env.KEYS_FILE = path.join(home, 'keys.env'); fs.writeFileSync(keys, 'OPENAI_API_KEY=stub\n');
let calls = 0;
globalThis.fetch = async (url, o) => {
  const b = JSON.parse(o.body), text = b.input[1].content.map(c => c.text).join('\n'), segs = text.split('\n').filter(l => l.startsWith('{"seg"')); await new Promise(r => setTimeout(r, 4000)); calls++;
  // request sizes for the AI cost model (DJ-PLAN §4.2): characters of the system prompt, the schema and the content
  console.log('ASTRA', calls, JSON.stringify({ name: b.text.format.name, system: b.input[0].content[0].text.length, schema: JSON.stringify(b.text.format.schema).length, content: text.length, max_out: b.max_output_tokens, segments: segs.length }), text.match(/KEY PRESSES SINCE YOUR LAST CALL:\n(.*)/)?.[1].slice(0, 300) ?? '');
  const dj = { readings: [{ seg: 0, reading: 'enjoying', sure: 0.5, why: 'stub' }], knobs: [{ knob: 'acid', want: 'more', strength: 0.5, why: 'stub' }], hypotheses: [{ label: `Canned DJ guess ${calls}`, direction: 'likes', confidence: 0.3, evidence: 'Canned.' }], move: { fn: calls === 2 ? 'breakdown' : 'none', genre: null, why: 'stub' }, say: `Canned DJ read ${calls}.` };
  return Response.json({ status: 'completed', usage: { input_tokens: 1, output_tokens: 1 }, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(dj) }] }] });
};
