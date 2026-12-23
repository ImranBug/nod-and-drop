// The sound samples of the start screen's setup (public/dj-setup.js): one short clip per style, cut from a record in crate/, so people
// can judge a sound instead of a genre name. Writes public/samples/*.m4a and samples.json; run it again when a record or a word changes.
//   node samples.mjs        (needs ffmpeg; free, nothing is downloaded)
// The server sends no byte ranges, so the files are short and have their index in front (faststart).
// Only records whose licence allows sharing altered versions (mayShare() in site.mjs): the clips are on the public site too.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { analyse } from './public/dj-engine.js';
import { loudnessTrim } from './public/dj-sound.js';

// key (kept in the setup cookie), record id, the style's name, what it sounds like. From slow and soft to fast and hard, which is the
// order on the page. Real records, where a style has one that may be shared.
const PICKS = [
  ['deephouse', 'Sven Tasnadi - La Gomera', 'Deep house', 'Warm, relaxed, easy groove'],
  ['afro', 'baobab-night', 'Afro house', 'Hand drums, sunny, rhythmic'],
  ['techhouse', 'AFM - Kerfuffle (Gabriel G Remix)', 'Tech house', 'Bouncy bass, dry drums'],
  ['melodic', 'Luis M - Amplitude', 'Melodic techno', 'Moody chords and melodies'],
  ['hypnotic', "Yildun Theory - I'm Parkër", 'Hypnotic techno', 'Dark loops that slowly shift'],
  ['dub', 'Archaic Revival - Dynamo', 'Dub techno', 'Soft, echoing, spacious'],
  ['acid', 'acid-rain', 'Acid techno', 'A squelching, rubbery synth'],
  ['peak', 'Kenni Sosa - Tribal Area', 'Peak-time techno', 'Hard kick, dark, driving'],
  ['uplifting', 'Afgin - Soul Uplifter', 'Uplifting trance', 'Big, emotional melodies'],
  ['progpsy', 'Uttara - Fiat Lux', 'Progressive psytrance', 'Deep, rolling, hypnotic bass'],
  ['goa', 'Afgin - Ray Of Light', 'Goa trance', 'Swirling, colourful melodies'],
  ['fullon', 'ITP - Lose Your Illusion (SynSUN Remix)', 'Full-on psytrance', 'Fast, bright, galloping bass'],
];
const ROOT = import.meta.dirname, OUT = path.join(ROOT, 'public/samples'), sr = 48000, PEAK = 10 ** (-1.5 / 20), FADE = [0.01, 1.2];
const files = fs.readdirSync(path.join(ROOT, 'crate')), side = id => JSON.parse(fs.readFileSync(path.join(ROOT, 'crate', `${id}.json`), 'utf8'));

// Where the music is in full swing. The DJ's own analysis gives the bars, the phrases and where kick and bass play; of the stretches
// where those stay for the whole clip, the one with the most going on above them (300-4000 Hz: chords, leads, voices, hand drums),
// its first 4 bars counted twice, because people decide within seconds. Loudness alone picked bare kick and bass.
function swing(an, n, [L, R]) {
  const med = [...an.low].sort((a, b) => a - b)[an.bars >> 1], bar = 240 / an.bpm * sr, mid = new Float32Array(an.bars), hp = Math.exp(-2 * Math.PI * 300 / sr), lp = Math.exp(-2 * Math.PI * 4000 / sr);
  for (let b = 0; b < an.bars; b++) {
    let l1 = 0, l2 = 0, h1 = 0, h2 = 0, s = 0; const i0 = Math.round(an.first * sr + b * bar), i1 = Math.min(L.length, Math.round(i0 + bar));
    for (let i = i0; i < i1; i++) { const v = (L[i] + R[i]) / 2; h1 = v + hp * (h1 - v); h2 = (v - h1) + hp * (h2 - (v - h1)); const x = v - h1 - h2; l1 = x + lp * (l1 - x); l2 = l1 + lp * (l2 - l1); s += l2 * l2; }
    mid[b] = Math.sqrt(s / (i1 - i0));
  }
  const full = b => b + n <= an.cues.outro && an.low.slice(b, b + n).every(v => v >= 0.8 * med), sum = (b, k) => mid.slice(b, b + k).reduce((s, v) => s + v, 0);
  const lines = []; for (let b = an.phrase; b < an.bars; b += 8) if (b >= an.groove && full(b)) lines.push(b);
  return lines.sort((a, b) => sum(b, n) + sum(b, 4) - sum(a, n) - sum(a, 4))[0] ?? an.groove;
}

fs.mkdirSync(OUT, { recursive: true });
const clips = PICKS.map(([key, id, name, words]) => {
  const j = side(id), raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(ROOT, 'crate', files.find(f => f.startsWith(`${id}.`) && !f.endsWith('.json'))), '-ac', '2', '-ar', String(sr), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 });
  const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), ch = [0, 1].map(c => Float32Array.from({ length: all.length >> 1 }, (_, i) => all[2 * i + c]));
  const an = analyse(ch, sr, j.bpm), bar = 240 / an.bpm, n = Math.ceil(15 / bar), at = swing(an, n, ch), from = Math.max(0, Math.round((an.first + at * bar - FADE[0]) * sr)), len = Math.round(n * bar * sr);   // whole bars, from just before the one
  const cut = ch.map(x => x.slice(from, from + len)), peak = cut.reduce((m, x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), m), 0);
  const trim = loudnessTrim({ sampleRate: sr, length: len, numberOfChannels: 2, getChannelData: c => cut[c] });
  console.log(`${key.padEnd(10)} ${id}: bar ${at} of ${an.bars} (${Math.round(from / sr)} s), ${n} bars, ${(len / sr).toFixed(1)} s`);
  return { cut, len, peak, trim, item: { key, name, words, id, title: j.credit?.title ?? j.title, artist: j.credit?.artist ?? null, licence: j.credit?.licence ?? null, page: j.credit?.page ?? null, genre: j.genre, sub: j.sub, bpm: j.measured?.bpm ?? j.bpm, lanes: j.lanes } };
});
// One loudness for all of them: as loud as the one with the highest peaks allows, so nothing is limited or squashed.
const level = Math.min(1, ...clips.map(c => PEAK / (c.peak * c.trim)));
for (const { cut, len, trim, item } of clips) {
  const out = new Float32Array(2 * len), [a, z] = FADE.map(s => Math.round(s * sr));
  for (let i = 0; i < len; i++) { const g = trim * level * Math.min(1, i / a, (len - i) / z); out[2 * i] = cut[0][i] * g; out[2 * i + 1] = cut[1][i] * g; }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(sr), '-ac', '2', '-i', '-', '-c:a', process.platform === 'darwin' ? 'aac_at' : 'aac', '-b:a', '160k', '-movflags', '+faststart', path.join(OUT, `${item.key}.m4a`)], { input: Buffer.from(out.buffer) });
}
fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(clips.map(c => c.item), null, 1) + '\n');
console.log(`${clips.length} clips at ${(-12 + 20 * Math.log10(level)).toFixed(1)} LUFS`);
