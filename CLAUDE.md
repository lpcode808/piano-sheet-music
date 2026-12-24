# Notes for agents

- **What it is.** Public-domain carols as sheet music that fits one portrait screen, in any key. It may grow into something a church band would use, so one song file has to keep serving every view (piano, tune, words).
- **`index.html` is built.** Edit `src/`, `songs/`, `fonts/` or `vendor/`, then run `node build.mjs`. `node build.mjs --check` fails if it is behind.
- **Files.** `src/abc.js` reads the songs and moves keys. `src/engrave.js` lays out and draws; it works in staff spaces and knows nothing of the page. `src/app.js` is the buttons, the words view, printing and playing. `src/glyphs.js` and `fonts/*.woff2` are made by `tools/fonts.py`.
- **The rule: a song never scrolls.** `tests/page.test.js` holds it for every song, key, view and verse choice on four screens, and checks that no words touch and how small the notes get.
- **Songs.** The four parts were written for this project; `tests/songs.test.js` checks chord symbols against the notes, ranges, and parallel fifths and octaves (a new phrase is a fresh start). Slurs are drawn from the held syllables (`_`) in the words, not from the ABC slurs.
- **`vendor/instruments.js`** is a copy of `instruments/instruments.js` from Audio in the Cloud. Change it there, not here.
- **Not done.** Nobody has listened to it or played from it. Not tried on a real phone or tablet. Lines break only at bar lines.
- UI text, comments and commit messages are plain and literal.
