# Notes for agents

- **What it is.** Public-domain carols as sheet music that fits one portrait screen, in any key. It may grow into something a church band would use, so one song file has to keep serving every view (piano, easy, tune, words).
- **`index.html` is built.** Edit `src/`, `songs/`, `fonts/` or `vendor/`, then run `node build.mjs`. `node build.mjs --check` fails if it is behind.
- **Files.** `src/abc.js` reads the songs and moves keys. `src/engrave.js` lays out and draws; it works in staff spaces and knows nothing of the page. `src/app.js` is the buttons, the words view, printing and playing. `src/glyphs.js` and `fonts/*.woff2` are made by `tools/fonts.py`.
- **The rule: a song never scrolls.** `tests/page.test.js` holds it for every song, key, view and verse choice on six screens, and checks that no words, slurs or verse numbers touch, that every dot is drawn, and how small the notes get. `tests/use.test.js` holds how it behaves: fingers, keys, playing, printing and what is kept between visits. Both run in about half a minute and can run side by side.
- **A tap in the middle of a song.** Hiding the buttons keeps the bars on their lines unless moving them makes the notes 8% larger (`KEEP` in `src/engrave.js`), and showing them puts every bar back.
- **What is saved** (`carols` in localStorage): a song's key by its name, not by how far it was moved, and `dark` only once someone has chosen.
- **Songs.** The four parts are public-domain hymnal settings from the Open Hymnal Project. `tests/songs.test.js` compares every note with its files in `tests/openhymnal/`, so don't tidy the harmony; the chord names are this project's, and are checked against the notes. A song with no file there is taken as a new arrangement and is also checked for parallel fifths and octaves. Slurs are drawn from the held syllables (`_`) in the words, not from the ABC slurs.
- **The easy view** plays the tune over `%%easy` chords from the song file. They are this project's own, simpler than the hymnal's. `ABC.leftHand` turns them into notes in a key: root, third and fifth from F2 up, with the top note moved under where the tune comes down to it. `tests/songs.test.js` checks that the tune goes with every chord and that the hands never meet, in all twelve keys.
- **Chord names set the width.** On a phone, Hark's piano page is as small as it is (4 to 5 px between staff lines) because of its slash chords. `chd` and `CHORD_GAP` in `src/engrave.js` are their size and spacing.
- **`vendor/instruments.js`** is a copy of `instruments/instruments.js` from Audio in the Cloud. Change it there, not here.
- **Live page.** `main` is served at lpcode808.github.io/piano-sheet-music, so what is merged there is public at once.
- **Not done.** Nobody has listened to it or played from it. Not tried on a real phone or tablet, or in Safari. Lines break only at bar lines.
- UI text, comments and commit messages are plain and literal.
