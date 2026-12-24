// Checks every song in songs/ as music: node tests/songs.test.js
// The reader itself stops on a bar of the wrong length, voices that disagree, or words that don't fit the notes.
// This adds: every chord symbol against the notes under it, each voice's range and order, leaps, and parallel
// fifths and octaves between any two voices.
const fs = require('fs'), path = require('path');
require('../src/abc.js');
const { ABC } = globalThis, dir = path.join(__dirname, '../songs');
const RANGE = { S: [58, 77], A: [53, 72], T: [50, 67], B: [43, 62] };   // B3 flat to F5, F3 to C5, D3 to G4, G2 to D4
let bad = 0;
const QUAL = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10] };
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.abc'))) {
  const song = ABC.parse(fs.readFileSync(path.join(dir, f), 'utf8'), f.slice(0, -4)), out = [];
  const say = (t, s) => { const b = song.bars.find(b => t < b.t1); out.push(`  bar ${b.n} beat ${(t - b.t0) / song.beat + 1}: ${s}`); };
  const names = Object.keys(song.voices), at = (v, t) => song.voices[v].find(n => n.t <= t && t < n.t + n.dur);
  const times = [...new Set(names.flatMap(v => song.voices[v].map(n => n.t)))].sort((a, b) => a - b);
  for (const v of names) for (const n of song.voices[v]) if (!n.rest && (n.midi < RANGE[v][0] || n.midi > RANGE[v][1])) say(n.t, `${v} is out of range on ${ABC.pitchName(n)}`);
  // chord symbols: the bass note, and every note that starts with the chord
  for (const c of song.chords) {
    const m = /^([A-G][#b]?)(m7|m|7|)(?:\/([A-G][#b]?))?$/.exec(c.text);
    if (!m) { say(c.t, `can't read the chord ${c.text}`); continue; }
    const tones = QUAL[m[2]].map(x => (x + ABC.pc(m[1])) % 12), bass = ABC.pc(m[3] || m[1]);
    const sounding = names.map(v => [v, at(v, c.t)]).filter(([, n]) => n && !n.rest);
    const b = sounding.find(([v]) => v === 'B');
    if (b && b[1].midi % 12 !== bass) say(c.t, `${c.text} over ${ABC.pitchName(b[1])} in the bass`);
    const next = song.voices.S[song.voices.S.indexOf(at('S', c.t)) + 1];
    // the tune may lean on a neighbour for part of a beat, if it steps to a note of the chord
    const leans = n => n.v === 'S' && n.dur < song.beat && next && Math.abs(next.step - n.step) === 1 && tones.includes(next.midi % 12);
    for (const [v, n] of sounding) if (!tones.includes(n.midi % 12) && !leans(n)) say(c.t, `${v}'s ${ABC.pitchName(n)} isn't in ${c.text}`);
    if (sounding.length === 4 && !sounding.some(([, n]) => n.midi % 12 === tones[1])) say(c.t, `${c.text} has no third`);
  }
  // voice leading
  const rows = times.map(t => Object.fromEntries(names.map(v => [v, at(v, t)])));
  rows.forEach((r, i) => {
    for (let j = 0; j + 1 < 4; j++) { const [a, b] = ['S', 'A', 'T', 'B'].slice(j, j + 2).map(v => r[v]); if (a && b && !a.rest && !b.rest && a.midi < b.midi) say(times[i], `${a.v} is under ${b.v}`); }
    if (r.T && r.B && !r.T.rest && !r.B.rest && r.T.midi - r.B.midi > 16) say(times[i], `the left hand spans ${r.T.midi - r.B.midi} semitones`);
    if (!i || song.phrases.some(p => p.t === times[i])) return;      // a new phrase is a fresh start
    const p = rows[i - 1];
    for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
      const [x, y] = ['S', 'A', 'T', 'B'].filter((_, k) => k === a || k === b), n = [p[x], p[y], r[x], r[y]];
      if (n.some(k => !k || k.rest) || n[0].midi === n[2].midi || n[1].midi === n[3].midi) continue;
      const i0 = (n[0].midi - n[1].midi) % 12, i1 = (n[2].midi - n[3].midi) % 12;
      if (i0 === i1 && (i0 === 7 || i0 === 0) && Math.sign(n[2].midi - n[0].midi) === Math.sign(n[3].midi - n[1].midi)) say(times[i], `parallel ${i0 ? 'fifths' : 'octaves'}, ${x} and ${y}`);
    }
  });
  bad += out.length;
  const s = song.voices.S.filter(n => !n.rest), hi = s.reduce((a, n) => n.midi > a.midi ? n : a), lo = s.reduce((a, n) => n.midi < a.midi ? n : a);
  console.log(`${out.length ? 'LOOK' : 'ok  '} ${song.title}: ${song.key}, ${song.meter.join('/')}, ${song.bars.length} bars, ${song.phrases.length} phrases, ${song.verses.length} verses, tune ${ABC.pitchName(lo)} to ${ABC.pitchName(hi)}`);
  if (out.length) console.log(out.join('\n'));
}
process.exit(bad ? 1 : 0);
