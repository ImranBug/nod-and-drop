# Nod & Drop

A DJ that mixes live in the browser and follows what you like. Pick one of nine invented DJs, press play, and tell it "more like this", "not this", calmer or harder.

**Try it:** https://nodanddrop.pagelume.com

![A DJ behind two decks](public/share.jpg)

## Run it

You need Node.js 22 or newer and Chrome.

```sh
git clone https://github.com/ImranBug/nod-and-drop.git
cd nod-and-drop
npm install
npm start
```

Then open http://localhost:5310. No API key is needed.

## Music

The repository comes with ten starter records, two per style, generated with Google's Lyria. The live site has about a hundred; most of those belong to other artists, so they are credited [on the site](https://nodanddrop.pagelume.com/credits.html) and not copied here.

To add your own, put audio files in `crate/`, named `Artist - Title (style).mp3`, and run `npm run prep` (needs ffmpeg). It measures tempo and phrases and works out how records mix together. Or make your own DJ in the app and give it songs there.

## How it works

- `public/dj-engine.js`: two decks, beat matching, phrase-aligned mixes, EQ and effects on the Web Audio API
- `public/dj-taste.js`: what it learns from you, and the choice of the next record
- `public/dj-layers.js`: decks 3 and 4 (the "Four decks" switch): hat loops, melodies and a voice over the two records, cut by `layers.mjs` from this project's own records
- `public/dj-booth.js`, `dj-booth-gl.js`, `dj-hands.js`: the DJ and the decks, drawn in WebGL, with hands that move the controls the mix is using
- `public/dj-mine.js`: DJs you make, and your own songs, kept in your browser
- `public/dj-camera.js`: optional camera control. Pictures are never saved or sent
- `server.mjs`: a small local server; `site.mjs` builds the public version without one (needs ffmpeg). A file `site.env` with `FEEDBACK_TO=you@example.com` adds the feedback button

No framework and no bundler. Some comments mention planning notes (`research/`, `DJ-PLAN`) that are not in this repository.

## Tests

`npm test`. About 25 of the 175 tests need the full record collection, so they fail with only the starter records. The browser tests (`npm run survive`) also need `npm install --no-save playwright` and ffmpeg.

## Optional paid AI

An AI adviser is off by default and nothing is ever sent to it. To try it, put `OPENAI_API_KEY=...` in a file called `.env` and start with `ASTRA=1 npm start`. You pay for those calls.

## Licence

The code is under the [MIT licence](LICENSE). The music samples and the MediaPipe files are not: see below.

## Credits

- The fonts in `public/fonts/` (Archivo and Familjen Grotesk) are under the SIL Open Font License; the licence files are beside them.
- The 15-second samples in `public/samples/` are excerpts of records under Creative Commons licences, several of them non-commercial. Artist, licence and source are in `public/samples/samples.json`. They keep their own licences.
- Camera features use [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google (Apache 2.0), including the two `.task` model files.

Made by [Imran Bughio](https://imranbughio.com) with Claude Code.
