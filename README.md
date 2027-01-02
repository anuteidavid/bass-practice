# Bass practice

Use it online: https://bass.anuteidavid.tech/

A practice app for five-string bass (B E A D G). Runs in the browser with no build step. A helper on the same computer writes bass tabs from recordings.

    npm start        # then open http://localhost:5173
    npm test

The online version is this folder, served by GitHub Pages from `main`. It has everything except writing tabs from recordings and searching for songs, which need the helper that `npm start` runs.

Use `localhost`, not a file path or a LAN address: browsers only allow the microphone on localhost or HTTPS.

- `js/home.js` the home page: what the app does and where your practice stands. `js/stage.js` draws its 3D bass and loads only there; `js/passage.js` lays that bass over the drawn neck on the way to the app, with `vendor/three` (MIT, `entry.js` lists the parts used)
- `assets/bass.glb` the bass, written by `blender -b --factory-startup -P assets/bass.py`. `assets/bass-wide.webp` and `bass-tall.webp` are pictures of it, shown while it loads and where there is no WebGL
- `js/dsp.js` pitch and pluck detection, plain functions tested in Node
- `js/audio.js` input, events (`pitch`, `note`, `onset`), drum sounds
- `js/neck.js` the neck drawing; `js/theory.js` note spelling and fingerings
- `js/groove.js`, `js/drill.js`, `js/songs.js`, `js/today.js` one file per screen
- `js/lessons.js` the theory and rhythm lessons as data; `js/learn.js` shows them inside Neck and Groove and checks what you play. `test/lessons.test.js` checks note names, intervals and chords, so run `npm test` after editing a lesson
- `js/ruler.js` a scale laid out in half steps; `js/groove-math.js` drum patterns, counting and timing
- `js/move.js` brings the history and songs over from the old address, on the first visit to bass.anuteidavid.tech
- `js/library.js` songs and files in IndexedDB, catalogue search; `js/tabview.js` tab drawing and import
- `js/tabtext.js` text tab parser; `js/timeline.js` bars in playing order; `js/align.js` matches a tab to a recording
- `transcriber/` the local server and tab writer: Demucs isolates the bass, Beat This finds the bars, Basic Pitch scores the notes, `notes.py` and `tab.py` turn that into a tab. Needs `uv` and `ffmpeg`. The first run downloads about 200 MB of models
- `style.css` the look, `home.css` the home page: liquid glass over deep lacquer, rosewood for anything that sounds, marigold only for what is sounding now. `js/glass.js` bends the light at the edges of the message at the bottom, in browsers that can. Type is Anybody (wide for low and slow, narrow for high and fast) and Atkinson Hyperlegible Next
- Songs you don't have as a file are heard through the computer's sound output (`parec`), only after pressing Write tab or Listen to the song. That audio is deleted once the tab is written
- `library/` what the built-in tabs are written from: `songs.txt`, `styles.txt` and public-domain Bach scores from the Mutopia Project (mutopiaproject.org). `uv run --no-project --with mido python library/build.py` rewrites `tabs/`. Only add music whose copyright has ended, or that you have a licence for
- `vendor/alphatab` the tab engine (MPL-2.0), unmodified
- `js/store.js` settings and history, kept in localStorage
