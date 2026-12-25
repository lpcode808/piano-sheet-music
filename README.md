# Carols: one page, any key

Christmas carols as sheet music that always fits one screen, held upright, with no scrolling and no page turns. Change the key with one tap and the notes, key signature and chord names are written again.

Open `index.html`. It is one file: no server, no network, nothing to install.

- **Four ways to read a song.** *Piano* is all four parts on two staves. *Easy* is the tune in the right hand and one plain three-note chord at a time in the left, mostly one or two a bar. *Tune* is the melody with chords. *Words* is the lyrics with chords, as large as fits.
- **Any key.** − and + move a semitone. The little keyboard jumps to a key and marks the usual one with a dot. Beside it (on a tablet, by the title) is how high and low the tune goes, so you can pick a key people can sing.
- **Verses** one at a time (bigger notes) or all together.
- **Play** it on a piano, with the notes lit as they sound. Tempo is in the song list.
- **For performing.** Tap the music to hide the buttons, swipe to change songs, spread two fingers to make it bigger, dark page for a dark room, and the screen stays on where the browser allows it. Each song remembers its key.
- **Send a song in a key:** the address holds it, such as `index.html#hark-the-herald-G-lead-2`.
- **Print** puts what you're looking at (piano, easy, tune or words) on one sheet of paper.
- Keyboard: arrows change the song and key, 1 to 9 the verse, 0 all verses, Space plays, F hides the buttons.

## Songs

| Song | Usual key | Words | Tune | Four parts |
|---|---|---|---|---|
| Joy to the World | D | Isaac Watts, 1719 | Antioch, from Handel | Lowell Mason, 1836 |
| Silent Night | B♭ | Joseph Mohr, 1816; tr. John F. Young, 1859 | Franz Gruber, 1818 | Concordia Kinderchöre, 1908 |
| O Come, All Ye Faithful | G | Latin; tr. Frederick Oakeley, 1841 | John F. Wade, c. 1743 | A Hymnal (Episcopal), 1916 |
| Hark! The Herald Angels Sing | F | Charles Wesley, 1739, alt. | Mendelssohn, 1840 | William H. Cummings, 1857 |

The words, tunes and four-part settings are in the public domain. The notes come from the [Open Hymnal Project](https://openhymnal.org/), which records where each setting was first printed. Its files for these songs are in `tests/openhymnal/`, and a test compares every note with them. The chord names were worked out from the notes for this project, and so were the easy view's simpler chords, which are not the hymnal's harmony. The words are the common hymnal ones, and in a few places (Hark's "heav'n-born", "the Virgin's womb", "Pleased as man with men to dwell") not the Open Hymnal's. Young's *Silent Night* is dated 1859, from his *Carols for Christmas Tide*; the Open Hymnal gives 1863, a later printing.

## Adding a song

Songs are plain text in [ABC notation](https://abcnotation.com), so they open in other music programs too. Copy one in `songs/`, change it, and build:

```
node build.mjs                 # puts everything into index.html
node tests/songs.test.js       # the music: bar lengths, words against notes, chords against notes, every note against the hymnal
node tests/page.test.js        # how it looks: every song, key, view and verse on six screens (needs playwright)
node tests/use.test.js         # how it behaves: fingers, keys, playing, printing, what it remembers (needs playwright)
```

One line of music is one phrase, with its words underneath, a line for each verse. The easy view's chords are the `%%easy` lines, a bar at a time: `G D` is half a bar each, `D . . G` holds D for three quarters of it, and `z` is a rest. The page works out the layout.

## How it fits

`src/engrave.js` tries every number of lines, finds the line breaks that need the least width, and keeps whichever count lets the notes be largest, preferring breaks at the ends of phrases.

## Credits

Music signs from Bravura and text from Edwin and Libre Franklin, all under the SIL Open Font License (`fonts/OFL-*.txt`), cut down and renamed. The piano is `instruments.js` 0.11.0 from Audio in the Cloud: computed, no recordings.
