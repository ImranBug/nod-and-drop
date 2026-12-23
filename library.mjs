// The DJ crate's Lyria prompts (research/genre-crate.md §3.3). Each record asks for the centre of its subgenre's tempo range, a
// timestamped structure (Lyria can't count bars) and the rhythm that subgenre is known by, in words: "kick-bass-bass-bass straight
// sixteenths" for psy (never "triplet"), a firm kick under swung house. Never name artists, DJs, labels or songs here.
// The first 26 records (crate/, 18 Dec) came from an older template; what they asked (tempo, key) and what they turned out to be
// (sub, lanes, energy) live in their sidecars. Lanes: {style: 'core'|'edge'|'gated'}; {} plays in "A mix" only.
// Lyria 4 stops near 5:05 whatever is asked (P0 asked for 8 minutes and got 5:04-5:07), so plans ask for 5 minutes and the timestamps
// mean what they say. What held over the 37 records made on 18 Dec:
//   - a drum intro said in the first sentence came (8+ bars) in 24 of 27; further down it was often ignored;
//   - the psy roll needs "just as loud as the kick" (3 of 5 pass with it, 0 of 2 without);
//   - swing wording never worked (0 of 5; the one pass was the P0 tech house at 54%): don't pay for swung house;
//   - 12 of 38 were blocked as "recitation" (free) at least once. The automatic retry usually clears it; 5 needed new wording.
// A made record's sidecar keeps the prompt really sent (`prompt`), since the wording here moved on between batches.
const MIN = 5;
const mmss = s => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const PLAN = {   // [end bar of a 256-bar plan, what plays]
  club: [[32, 'DJ intro: drums only, kick, hi-hats, shaker and clap, gradually adding percussion; absolutely no bass, no chords and no melody yet'], [64, 'the bassline and music enter together'], [128, 'main groove with the full hook'], [160, 'breakdown: no kick, pads and melody, building tension'], [224, 'drop back into the full groove'], [256, 'DJ outro: drums only']],
  psy: [[16, 'kick and hi-hats only'], [32, 'the rolling bass enters'], [128, 'main groove, a new element every 8 bars'], [152, 'breakdown: no kick, atmosphere and melody'], [224, 'full groove returns, peak section'], [256, 'DJ outro: kick and hi-hats only']],
  pop: [[16, 'DJ intro: kick, hi-hats and percussion only'], [48, 'first verse with the bass and chords'], [80, 'chorus with the full hook'], [112, 'second verse'], [144, 'chorus'], [176, 'breakdown: no kick, the vocal and chords alone'], [224, 'final chorus, full energy'], [256, 'DJ outro: kick, hi-hats and percussion only']],
  tool: [[32, 'kick and hi-hats only'], [128, 'the full percussion groove, a new layer every 8 bars'], [160, 'the kick drops out, hand drums and shakers alone'], [224, 'the full percussion groove returns'], [256, 'DJ outro: kick and hi-hats only']],
  beatless: [[32, 'fades in slowly from near silence'], [96, 'the main theme unfolds, slowly evolving'], [160, 'a fuller, warmer swell'], [224, 'the theme returns and thins out'], [256, 'fades out slowly to near silence']],
};
const v = (id, title, genre, sub, lanes, bpm, energy, what, rhythm, sound, { shape = 'club', min = MIN, vocal = false, beatless = false } = {}) => {
  const tempo = bpm || 120, n = Math.round(min * tempo / 32) * 8, at = b => Math.round(b * n / 1024) * 4, t = bars => mmss(bars * 240 / tempo);
  const plan = PLAN[shape].map(([b, s], i, p) => `[${t(i ? at(p[i - 1][0]) : 0)}-${t(at(b))}] ${s}.`).join(' ');
  const opens = shape === 'club' || shape === 'psy' ? ` that opens with ${t(at(PLAN[shape][0][0]))} of kick drum and hi-hats only, before any bass, chords or melody` : '';   // 2nd pilot: trance and melodic ignored the intro further down
  return { id, title, genre, sub, lanes, bpm, energy, vocal, beatless, prompt: `An original ${what} ${vocal ? 'song' : 'track'} for DJs${opens}, ` +
    (beatless ? 'beatless: no drums, no kick, no percussion and no steady pulse at all' : `exactly ${bpm} BPM, steady tempo`) + ', ' +
    (vocal ? 'with an original, newly written English lead vocal and a big singable chorus hook' : 'instrumental, no vocals') + `, about ${t(n)} long${beatless ? '' : ', an extended club mix'}. ` +
    (rhythm ? `Rhythm: ${rhythm}. ` : '') + `Sound: ${sound}. ` +
    (beatless ? 'Clean, spacious, professional mixdown. ' : 'Loud, tight, professional club mixdown with a clean, defined low end and no distortion unless asked. ') + `Structure: ${plan}` };
};
const KBBB = 'a bass-heavy, relentless straight sixteenth-note rolling bassline, the loudest element of the mix: on every beat one short, tight kick followed by three punchy bass notes just as loud as the kick, kick-bass-bass-bass, repeated continuously through the whole groove; straight grid, no swing';   // pilots 1-2: the roll sat at half the kick's level
const SHUFFLE = 'strongly swung, shuffled sixteenth-note closed hi-hats, obvious long-short timing, the second and fourth sixteenths clearly delayed';
const OFFBEAT = 'four-on-the-floor kick; one loud, punchy bass note exactly halfway between each pair of kicks, just as loud as the kick, kick-bass-kick-bass, nothing between them';   // pilot 3: the offbeat bass was too soft
const AFRO = 'a steady four-beat kick under a repeating three-against-two hand-drum rhythm; interlocking high and low congas, wooden percussion, a continuous shaker; a rolling syncopated bass following the chord root';
export const CRATE = [
  // P0 pilot: length, roll, swing and breakdown
  v('quartz-engine', 'Quartz Engine', 'Full-on psytrance', 'driving-psy', { psy: 'core' }, 142, 4, 'driving psytrance', KBBB, 'dry mono bass on one root note with a slowly opening filter, crisp offbeat hi-hats, tension effects, short delay throws, minimal melody. Driving, hypnotic, relentless', { shape: 'psy', min: 8 }),
  v('elastic-hour', 'Elastic Hour', 'Tech house', 'tech-house', { house: 'core' }, 126, 3, 'tech house', `a firm, punchy four-on-the-floor kick on every beat; ${SHUFFLE}; a syncopated rubbery bass riff in the gaps between kicks`, 'claps on 2 and 4, a short wordless vocal-chop hook, shaker. Groovy, bouncy', { min: 8 }),
  v('altitude-glow', 'Altitude Glow', 'Trance', 'uplifting', { trance: 'core' }, 138, 5, 'uplifting trance', OFFBEAT, 'supersaw chords, a plucked arpeggio, a 32-bar breakdown with piano and strings, a snare-roll build, an anthem lead on the drop. Euphoric', { min: 8 }),
  // Afro house: a house edge, next to deep house only
  v('red-earth', 'Red Earth', 'Afro house', 'afro-house', { house: 'edge' }, 122, 3, 'Afro house', AFRO, 'spacious minor chords, a marimba motif, restrained. Soulful, hypnotic'),
  v('baobab-night', 'Baobab Night', 'Afro house', 'afro-house', { house: 'edge' }, 122, 3, 'Afro house', AFRO, 'a kalimba motif over warm, spacious minor pads, a soft wooden flute phrase, restrained. Deep, rolling, late-night'),
  // The eclectic bridge pack: "A mix" only (neo-rave is also trance's gated peak)
  v('broken-signal', 'Broken Signal', 'Breakbeat', 'breakbeat', {}, 130, 3, 'breakbeat electro', 'syncopated breakbeat drums with no four-on-the-floor kick: kick on the one and the "and" of two, a cracking snare on two and four, busy ghost notes', 'a funky electro bassline, robotic synth stabs, filtered acid touches. Funky, gritty'),
  v('two-step-rain', 'Two Step Rain', 'UK garage', 'uk-garage', {}, 132, 3, 'UK garage two-step', `two-step drums: the kick skips beats two and four, crisp snares on two and four; ${SHUFFLE}; a warm wobbling sub bass`, 'organ stabs, chopped wordless vocal fragments, smooth chords. Late-night, bouncy'),
  v('neon-cathedral', 'Neon Cathedral', 'Trance', 'neo-rave', { trance: 'gated' }, 150, 5, 'neo-rave hard trance', 'a hard, distorted kick on every beat with a rolling offbeat bass between the kicks', 'supersaw trance chords, rave stabs and hoover leads, a euphoric breakdown with trance chords, then a hard drop. Euphoric and hard'),
  v('thunder-press', 'Thunder Press', 'Gabber', 'gabber', {}, 175, 5, 'gabber hardcore', 'a heavily distorted, booming, pitched kick drum on every beat, fast and relentless; the kick carries the bass', 'rave stabs, hoover synths, a menacing lead riff, short breakdowns with a pitched-kick melody. Aggressive, euphoric'),
  v('slow-motion-city', 'Slow Motion City', 'Drum & bass', 'half-time', {}, 87, 3, 'half-time bass music', 'half-time drums: a heavy kick on the one and a big snare on beat three of every bar, sparse sixteenth hi-hats', 'a deep wobbling sub bass, emotional pads, a sparse melodic lead. Heavy, emotional, spacious'),
  v('deep-current', 'Deep Current', 'Drum & bass', 'drum-and-bass', {}, 174, 4, 'atmospheric drum and bass', 'fast broken drums: a kick on the one and just after the two, sharp snares on two and four, rolling shuffled hi-hats; a deep rolling sub bass', 'warm airy pads, a chopped drum break in places, a growling low bass, soft melodic fragments. Rolling, atmospheric'),
  v('summer-signal', 'Summer Signal', 'Pop', 'pop', {}, 120, 3, 'city-pop flavoured dance-pop', 'a four-on-the-floor kick, slap bass, crisp claps on two and four', 'glossy electric piano, funky clean guitar, bright synth brass, an original catchy chorus. Sunny, nostalgic, upbeat', { shape: 'pop', vocal: true }),
  // Plan B: psy 6
  v('carbon-loop', 'Carbon Loop', 'Full-on psytrance', 'driving-psy', { psy: 'core' }, 142, 4, 'driving psytrance', KBBB, 'a punchy bass with a resonant filter opening over 16 bars, metallic offbeat hi-hats, a short acid stab answering every 8 bars, rising noise sweeps. Dark, driving', { shape: 'psy' }),
  v('pulse-reactor', 'Pulse Reactor', 'Full-on psytrance', 'driving-psy', { psy: 'core' }, 142, 4, 'driving psytrance', KBBB, 'a rubbery mono bass, crisp offbeat hi-hats, tight rimshots, delay-thrown synth stabs, a slowly rising tension riser. Hypnotic, relentless', { shape: 'psy' }),
  v('night-circuit', 'Night Circuit', 'Full-on psytrance', 'driving-psy', { psy: 'core' }, 142, 4, 'driving psytrance', KBBB, 'a deep subby bass, layered shakers, a filtered growl sweeping through, sparse spacey effects. Tense, driving', { shape: 'psy' }),
  v('sun-garden', 'Sun Garden', 'Full-on psytrance', 'full-on', { psy: 'core' }, 145, 4, 'full-on morning psytrance', `${KBBB}; the bass jumps to the octave every few bars`, 'bright twisting squelchy lead melodies trading call and response, bubbling effects, a melodic breakdown. Euphoric, sunny, playful', { shape: 'psy' }),
  v('moss-temple', 'Moss Temple', 'Progressive psytrance', 'progressive-psy', { psy: 'core' }, 138, 3, 'progressive psytrance', `${KBBB}; a rounder, deeper bass tone than harder psytrance, kick and bass cleanly separated`, 'deep atmospheric pads, a plucked motif that evolves every 8 bars, filtered delays. Patient, hypnotic', { shape: 'psy' }),
  v('crowd-totem', 'Crowd Totem', 'Full-on psytrance', 'festival-psy', { psy: 'core' }, 141, 5, 'festival psytrance', `${KBBB}; a snare-roll build into a big drop`, 'a big singable synth lead hook, tribal toms, chanted wordless vocal textures, risers. Anthemic', { shape: 'psy' }),
  // house 5
  v('velvet-shuffle', 'Velvet Shuffle', 'Tech house', 'tech-house', { house: 'core' }, 126, 4, 'tech house', `a firm, punchy four-on-the-floor kick on every beat; ${SHUFFLE}; a syncopated rubbery bass riff in the gaps between kicks`, 'claps on 2 and 4, a chunky organ stab riff, shaker, a filtered sweep before each drop. Groovy, tough'),
  v('loose-change', 'Loose Change', 'Tech house', 'tech-house', { house: 'core' }, 126, 3, 'tech house', `a firm, punchy four-on-the-floor kick on every beat; ${SHUFFLE}; a plucky muted bass riff in the gaps between kicks`, 'rimshot and conga accents, claps on 2 and 4, a short percussive synth hook. Bouncy, playful'),
  v('micro-bloom', 'Micro Bloom', 'Minimal', 'minimal-deep-tech', { house: 'core' }, 128, 3, 'minimal deep tech', `a firm kick on every beat, bumpy short sub-bass notes slightly off the grid; swung shakers and ${SHUFFLE}`, 'clicky micro percussion, sparse, tiny changes every 8 bars. Hypnotic'),
  v('amber-lounge', 'Amber Lounge', 'Deep house', 'deep-house', { house: 'core' }, 122, 2, 'deep house', `a firm, clearly audible round kick on every beat; ${SHUFFLE}; a round, warm bassline`, 'soft electric piano chords with jazzy sevenths, a gentle organ, roomy echoes. Warm, late-night, intimate'),
  v('plaza-heat', 'Plaza Heat', 'Tech house', 'latin-tech', { house: 'core' }, 127, 4, 'Latin tech house', 'a firm four-on-the-floor kick on every beat, a syncopated bassline, layered timbales and congas', 'bright brass hits, lively percussion fills, a sunny organ line. Upbeat, bouncy'),
  // melodic 5
  v('ion-drift', 'Ion Drift', 'Melodic techno', 'rolling-melodic', { melodic: 'core' }, 126, 3, 'rolling melodic techno', 'a driving rolling sixteenth-note bassline under a tight kick', 'a slowly opening analog synth sequence, moody minor pads, a tight, defined reverb. Driving, emotional'),
  v('mirror-lake', 'Mirror Lake', 'Melodic techno', 'rolling-melodic', { melodic: 'core' }, 126, 3, 'rolling melodic techno', 'a driving rolling sixteenth-note bass, a tight kick', 'a pulsing analog sequence that slowly opens, a deep warm pad, glassy plucks, short defined reverb. Introspective, driving'),
  v('distant-fires', 'Distant Fires', 'Melodic techno', 'cinematic-melodic', { melodic: 'core' }, 123, 4, 'cinematic melodic techno', OFFBEAT, 'a long cinematic breakdown with a soaring lead and strings, a big build, the lead returns on the drop. Epic'),
  v('slow-tide', 'Slow Tide', 'Progressive house', 'progressive-house', { melodic: 'core', house: 'edge' }, 123, 3, 'underground progressive house', 'a rolling bassline under a firm, round four-on-the-floor kick', 'evolving textures, layered plucks, a long hypnotic build. Subtle'),
  v('linen-sky', 'Linen Sky', 'Melodic techno', 'melodic-house', { melodic: 'core' }, 122, 2, 'melodic house', 'a steady, firm four-on-the-floor kick and a smooth low bassline', 'warm analog pads, light bell tones, a melody that unfolds slowly over many bars. Gentle, hopeful'),
  // trance 5
  v('cloud-harbour', 'Cloud Harbour', 'Trance', 'uplifting', { trance: 'core' }, 138, 5, 'uplifting trance', OFFBEAT, 'bright supersaw chords, a gated arpeggio, a 32-bar breakdown with solo piano and a string section, a long snare-roll build, a soaring anthem lead on the drop. Euphoric, emotional'),
  v('aurora-line', 'Aurora Line', 'Trance', 'uplifting', { trance: 'core' }, 138, 5, 'uplifting trance', OFFBEAT, 'soaring supersaw chords, a rolling plucked arpeggio, a 32-bar breakdown with strings and a choir pad, a snare-roll build, a big anthem lead on the drop. Uplifting'),
  v('hypnos-gate', 'Hypnos Gate', 'Trance', 'raw-trance', { trance: 'core' }, 140, 4, 'raw hypnotic trance', 'a rolling sixteenth-note bass under a tight kick', 'gated pads, a hypnotic acid sequence, psychedelic textures. Dark, hypnotic'),
  v('steel-anthem', 'Steel Anthem', 'Trance', 'tech-trance', { trance: 'core' }, 140, 4, 'tech trance', `punchy techno ${OFFBEAT}`, 'a distorted stab riff, acid accents, a big melodic break, then a stripped, aggressive drop. Tough'),
  v('tidewater', 'Tidewater', 'Progressive trance', 'progressive-trance', { trance: 'core', melodic: 'edge' }, 132, 3, 'progressive trance', 'a rolling sixteenth-note bass under an offbeat pulse', 'a hypnotic plucked arpeggio, a gentle 16-bar break. Building'),
  // techno 2
  v('grit-mill', 'Grit Mill', 'Techno', 'raw', { techno: 'core' }, 140, 4, 'raw groove techno', 'a saturated punchy kick, short sub pulses between kicks, interlocking rolling low tom and percussion loops', 'raw, loop-based, almost no melody. Physical'),
  v('knock-loop', 'Knock Loop', 'Techno', 'hardgroove', { techno: 'core' }, 142, 4, 'hardgroove techno', 'funky syncopated looped percussion, toms and cowbell, a swung shaker, a bouncy bass', 'loop-built, groovy, little melody'),
  // bridges for every style: beatless ambient (A mix only) and a percussion tool
  v('still-water', 'Still Water', 'Ambient', 'ambient', {}, null, 1, 'ambient', '', 'warm evolving pads, a slow felt-piano motif, soft granular shimmer, deep reverb. Calm, weightless', { shape: 'beatless', beatless: true }),
  v('glass-dawn', 'Glass Dawn', 'Ambient', 'ambient', {}, null, 1, 'cinematic ambient', '', 'slow string swells, airy synth drones, distant bell tones, wide stereo. Tender, transcendent', { shape: 'beatless', beatless: true }),
  v('hand-machine', 'Hand Machine', 'Techno', 'percussion', { techno: 'edge' }, 128, 2, 'percussion-only DJ tool', 'a steady four-on-the-floor kick with layered hand drums, shakers, rimshots and claps in interlocking loops', 'percussion only: no bassline, no chords, no melody, no pads. Dry, tight, groovy', { shape: 'tool' }),
];
