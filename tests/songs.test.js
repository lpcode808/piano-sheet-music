// Checks every song in songs/ as music: node tests/songs.test.js
// The reader itself stops on a bar of the wrong length, voices that disagree, or words that don't fit the notes.
// This adds: every note and rest of the four parts against the hymnal it came from (tests/openhymnal/), every chord symbol
// against the notes under it, each voice's range, and that two hands can reach it. A song with no file in
// tests/openhymnal/ is taken as newly arranged, and is also checked for parallel fifths and octaves.
const fs = require('fs'), path = require('path');
require('../src/abc.js');
const { ABC } = globalThis, dir = path.join(__dirname, '../songs');
const RANGE = { S: [58, 77], A: [53, 72], T: [50, 67], B: [41, 62] };   // B3 flat to F5, F3 to C5, D3 to G4, F2 to D4
const QUAL = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11] };
let bad = 0;
// the hymnal's file, made readable to our reader: its voice names, and none of its decorations, words or dotted slurs
function source(id) {
  const file = path.join(__dirname, 'openhymnal', id + '.abc'); if (!fs.existsSync(file)) return null;
  const V = { S1V1: 'S', S1V2: 'A', S2V1: 'T', S2V2: 'B' };
  const text = fs.readFileSync(file, 'utf8').split('\n').filter(l => /^\[V:|^[LK]:/.test(l) || /^M:/.test(l)).map(l => l.replace(/^([LMK]): */, '$1:').replace(/^\[V: ?(\w+)\]/, (_, v) => `[V:${V[v]}]`).replace(/\[Q:[^\]]*\]|![^!]*!|\.|(?<=\()'/g, '').replace(/x/g, 'z')).join('\n');
  return ABC.parse(text, 'openhymnal/' + id);
}
// where a voice is silent, however the rests are divided
const silent = (song, v) => song.voices[v].filter(n => n.rest).reduce((l, n) => { const p = l.at(-1); if (p && p[1] === n.t) p[1] += n.dur; else l.push([n.t, n.t + n.dur]); return l; }, []).join(' ');
const sung = (song, v) => song.voices[v].filter(n => !n.rest).map(n => `${n.t}:${n.midi}:${n.dur}`);
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.abc'))) {
  const id = f.slice(0, -4), song = ABC.parse(fs.readFileSync(path.join(dir, f), 'utf8'), id), out = [], src = source(id);
  const say = (t, s) => { const b = song.bars.find(b => t < b.t1); out.push(`  bar ${b.n} beat ${(t - b.t0) / song.beat + 1}: ${s}`); };
  const names = Object.keys(song.voices), at = (v, t) => song.voices[v].find(n => n.t <= t && t < n.t + n.dur);
  const times = [...new Set(names.flatMap(v => song.voices[v].map(n => n.t)))].sort((a, b) => a - b);
  let notes = 0;
  if (src) for (const v of names) {
    const a = sung(song, v), b = sung(src, v); notes += b.length;
    if (silent(song, v) !== silent(src, v)) out.push(`  ${v} rests at ${silent(song, v)}, in the hymnal at ${silent(src, v)}`);
    if (src.key !== song.key) out.push(`  written in ${song.key}, the hymnal in ${src.key}`);
    for (const n of a) if (!b.includes(n)) say(+n.split(':')[0], `${v} has a note the hymnal doesn't (${n})`);
    for (const n of b) if (!a.includes(n)) say(+n.split(':')[0], `${v} is missing one of the hymnal's (${n})`);
  }
  for (const v of names) for (const n of song.voices[v]) if (!n.rest && (n.midi < RANGE[v][0] || n.midi > RANGE[v][1])) say(n.t, `${v} is out of range on ${ABC.pitchName(n)}`);
  // chord symbols: the bass note, and every note that sounds as the chord starts
  song.chords.forEach((c, ci) => {
    const m = /^([A-G][#b]?)(maj7|m7|m|7|)(?:\/([A-G][#b]?))?$/.exec(c.text);
    if (!m) return say(c.t, `can't read the chord ${c.text}`);
    const root = ABC.pc(m[1]), tones = QUAL[m[2]].map(x => (x + root) % 12), bass = ABC.pc(m[3] || m[1]);
    const sounding = names.map(v => [v, at(v, c.t)]).filter(([, n]) => n && !n.rest), b = sounding.find(([v]) => v === 'B');
    if (b && b[1].midi % 12 !== bass) say(c.t, `${c.text} over ${ABC.pitchName(b[1])} in the bass`);
    // a note may lean on the chord from a step away: one no longer than a beat, or one held over from before
    const leans = n => {
      const l = song.voices[n.v], i = l.indexOf(n), next = l[i + 1], prev = l[i - 1];
      return next && !next.rest && Math.abs(next.step - n.step) === 1 && tones.includes(next.midi % 12) && (n.dur <= song.beat || n.t < c.t || prev?.midi === n.midi);
    };
    for (const [v, n] of sounding) if (!tones.includes(n.midi % 12) && !leans(n)) say(c.t, `${v}'s ${ABC.pitchName(n)} isn't in ${c.text}`);
    const same = ci && song.chords[ci - 1].text[0] === c.text[0];
    if (sounding.length === 4 && !/7/.test(m[2]) && !same && !sounding.some(([, n]) => n.midi % 12 === tones[1])) say(c.t, `${c.text} has no third`);
  });
  const rows = times.map(t => Object.fromEntries(names.map(v => [v, at(v, t)])));
  rows.forEach((r, i) => {
    const on = v => r[v] && !r[v].rest;
    for (let j = 0; j + 1 < 4; j++) { const [a, b] = ['S', 'A', 'T', 'B'].slice(j, j + 2); if (on(a) && on(b) && r[a].midi < r[b].midi) say(times[i], `${a} is under ${b}`); }
    // the tenor falls to whichever hand can reach it: a tenth in the left, an octave and a note in the right
    if (on('T') && on('B') && on('S') && r.T.midi - r.B.midi > 16 && r.S.midi - r.T.midi > 14) say(times[i], `neither hand reaches the tenor's ${ABC.pitchName(r.T)}`);
    if (src || !i || song.phrases.some(p => p.t === times[i])) return;      // a new phrase is a fresh start
    const p = rows[i - 1];
    for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
      const x = 'SATB'[a], y = 'SATB'[b], n = [p[x], p[y], r[x], r[y]];
      if (n.some(k => !k || k.rest) || n[0].midi === n[2].midi || n[1].midi === n[3].midi) continue;
      const i0 = (n[0].midi - n[1].midi) % 12, i1 = (n[2].midi - n[3].midi) % 12;
      if (i0 === i1 && (i0 === 7 || i0 === 0) && Math.sign(n[2].midi - n[0].midi) === Math.sign(n[3].midi - n[1].midi)) say(times[i], `parallel ${i0 ? 'fifths' : 'octaves'}, ${x} and ${y}`);
    }
  });
  // the easy view's chords: every note of the tune is in the chord it's played over, is its seventh, passes by step,
  // or is a short note that arrives early at the next one
  const T = song.voices.S.filter(n => !n.rest); if (!song.easy.some(c => c.text !== 'z')) out.push('  has no easy chords');
  for (const c of song.easy) {
    if (c.text === 'z') continue;
    const root = ABC.pc(c.text.replace('m', '')), tones = QUAL[c.text.endsWith('m') ? 'm' : ''].map(x => (x + root) % 12), clash = p => tones.some(x => [1, 11].includes((p - x + 12) % 12));
    T.forEach((n, i) => {
      const p = n.midi % 12, step = m => m && Math.abs(m.step - n.step) === 1; if (n.t < c.t || n.t >= c.t + c.dur || tones.includes(p) || p === (root + 10) % 12) return;
      if (!step(T[i + 1]) && !(n.dur < song.beat && T[i + 1]?.midi === n.midi) && !(step(T[i - 1]) && n.dur <= song.beat && !clash(p))) say(n.t, `the tune's ${ABC.pitchName(n)} doesn't go with the easy chord ${c.text}`);
    });
  }
  // in every key the left hand stays under the tune, on or near its staff, within an octave
  for (let k = -6; k < 6; k++) { const sh = ABC.shift(song.key, k); for (const c of ABC.leftHand(song, sh)) if (c.notes.length) {
    const m = c.notes.map(n => n.midi), low = Math.min(...T.filter(n => n.t < c.t + c.dur && n.t + n.dur > c.t).map(n => n.midi + k));
    if (m.at(-1) >= low || m[0] < 36 || m.at(-1) - m[0] > 12 || c.notes.some(n => Math.abs(n.alter) > 1)) say(c.t, `in ${sh.key} the easy ${c.text} is ${c.notes.map(ABC.pitchName)}, under a tune that comes down to ${low}`);
  } }
  bad += out.length;
  const s = song.voices.S.filter(n => !n.rest).sort((a, b) => a.midi - b.midi);
  console.log(`${out.length ? 'LOOK' : 'ok  '} ${song.title}: ${song.key}, ${song.bars.length} bars, ${song.verses.length} verses, tune ${ABC.pitchName(s[0])} to ${ABC.pitchName(s.at(-1))}, ${src ? `${notes} notes checked against the hymnal` : 'a new arrangement'}`);
  if (out.length) console.log(out.join('\n'));
}
process.exit(bad ? 1 : 0);
