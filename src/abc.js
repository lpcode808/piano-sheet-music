// Reads the songs: a small, strict reader for the part of ABC notation (abcnotation.com, v2.1) the songs use.
// One file is one song: a header, then the music a phrase at a time, each phrase as one line for each voice
//   [V:S] "D"d2 c>B | A3 "Em/G"G | ...
// with the words under the soprano's line, one w: line for each verse (a single w: line is sung in every verse).
// A new soprano line starts a new phrase; the page prefers to end its systems there, and the words view breaks there.
// Read: notes, rests (z), ^ _ = accidentals, octaves (, and '), lengths (2, 3/2, /), dotted pairs (> and <), ties (-),
// chord symbols in quotes, bar lines. %%easy lines hold the easy view's chords, bar by bar: the chords in a bar share
// it equally, a dot holds the one before for another share, and z is a rest. Slurs in ( ) are for other programs: the page draws its own from the words.
(function (root) {
'use strict';
const Q = 48;                                   // ticks in a quarter note
const LET = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11];
const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6 };
const ORDER = [3, 0, 4, 1, 5, 2, 6];            // F C G D A E B, as letter numbers: the order sharps are written in
const keyAlters = k => {                        // what the key signature does to each letter, C to B
  const f = FIFTHS[k], a = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < Math.abs(f); i++) a[f > 0 ? ORDER[i] : ORDER[6 - i]] = Math.sign(f);
  return a;
};
const frac = s => { const m = /^(\d*)(\/*)(\d*)$/.exec(s); return (m[1] ? +m[1] : 1) / (m[2] ? (m[3] ? +m[3] : 2 ** m[2].length) : 1); };

function parse(text, id) {
  const song = { id, title: '', credits: [], meter: [4, 4], key: 'C', bpm: 100, beat: Q, voices: {}, chords: [], phrases: [], verses: [], bars: [] };
  let unit = Q / 2, alters = keyAlters('C'), state = {}, last = null;
  const fail = (n, why) => { throw new Error(`${id}.abc:${n + 1}: ${why}`); };
  const easy = [];
  text.split(/\r?\n/).forEach((raw, n) => {
    const ez = /^%%easy\s+(.*?)\s*\|?\s*$/.exec(raw);
    if (ez) return void easy.push(...ez[1].split('|').map(b => b.trim().split(/\s+/)));
    const line = raw.replace(/(^|\s)%.*$/, '').trim();
    if (!line) return;
    const head = /^([A-Za-z]):\s*(.*)$/.exec(line);
    if (head && head[1] === 'w') {
      if (!last) fail(n, 'words before any music');
      return void last.words.push(head[2]);
    }
    if (head) {
      const [, k, v] = head;
      if (k === 'T') song.title = v;
      else if (k === 'C') song.credits.push(v);
      else if (k === 'M') song.meter = v.split('/').map(Number);
      else if (k === 'L') unit = 4 * Q * frac(v);
      else if (k === 'Q') { const m = /^(\d+\/\d+)=(\d+)$/.exec(v); song.beat = 4 * Q * frac(m[1]); song.bpm = +m[2]; }
      else if (k === 'K') { if (!(v in FIFTHS)) fail(n, `unknown key ${v}`); song.key = v; alters = keyAlters(v); }
      return;
    }
    const v = /^\[V:(\w+)\]\s*(.*)$/.exec(line);
    if (!v) return fail(n, `can't read "${line}"`);
    const st = state[v[1]] ||= { t: 0, bars: [], acc: {}, notes: song.voices[v[1]] = [], tie: null, chord: null };
    if (v[1] === 'S') { last = { t: st.t, from: st.notes.length, words: [], line: n }; song.phrases.push(last); }
    const re = /\s+|"([^"]*)"|(\|\]|\|\||\|)|([()])|(-)|([<>])|([\^_=]*)([A-Ga-gz])([,']*)(\d*\/*\d*)/y;
    let at = 0, swing = 0;
    while (at < v[2].length) {
      re.lastIndex = at;
      const m = re.exec(v[2]);
      if (!m) fail(n, `can't read "${v[2].slice(at)}"`);
      at = re.lastIndex;
      if (m[1] !== undefined) st.chord = m[1];
      else if (m[2]) { st.bars.push(st.t); st.acc = {}; }
      else if (m[4]) st.tie = st.notes.at(-1);
      else if (m[5]) {                          // a>b: the first half as long again, the second half as long
        const p = st.notes.at(-1), d = p.dur / 2 * (m[5] === '>' ? 1 : -1);
        p.dur += d; st.t += d; swing = -d;
      } else if (m[7]) {
        const dur = unit * frac(m[9]) + swing; swing = 0;
        const note = { v: v[1], t: st.t, dur };
        if (m[7] === 'z') note.rest = true;
        else {
          const low = m[7] === m[7].toLowerCase(), li = LET.indexOf(m[7].toUpperCase());
          const oct = 4 + low + (m[8].match(/'/g) || []).length - (m[8].match(/,/g) || []).length;
          note.step = oct * 7 + li;             // letters counted up from C0: middle C is 28
          if (m[6]) st.acc[note.step] = m[6] === '=' ? 0 : (m[6][0] === '^' ? 1 : -1) * m[6].length;
          note.alter = st.acc[note.step] ?? alters[li];
          note.midi = 12 * (oct + 1) + NAT[li] + note.alter;
          if (st.tie) { if (st.tie.midi !== note.midi) fail(n, 'a tie between two pitches'); note.tied = true; st.tie.tie = true; st.tie = null; }
        }
        if (st.chord !== null) { song.chords.push({ t: st.t, text: st.chord }); st.chord = null; }
        st.notes.push(note); st.t += dur;
      }
    }
  });
  // bars, from the soprano's bar lines; the other voices must agree
  const S = state.S;
  for (const [k, st] of Object.entries(state)) if (st.bars.join() !== S.bars.join()) throw new Error(`${id}.abc: voice ${k}'s bar lines don't match the soprano's: ${st.bars} against ${S.bars}`);
  song.len = S.t;
  song.chords.sort((a, b) => a.t - b.t);        // a chord may be written over any voice
  const full = 4 * Q * song.meter[0] / song.meter[1];
  S.bars.forEach((t1, i) => { const t0 = i ? S.bars[i - 1] : 0; song.bars.push({ t0, t1, n: 0 }); });
  song.pickup = song.bars[0].t1 - song.bars[0].t0 < full ? song.bars[0].t1 : 0;
  song.bars.forEach((b, i) => {
    b.n = i + (song.pickup ? 0 : 1);
    const want = i === 0 && song.pickup ? song.pickup : i === song.bars.length - 1 && song.pickup ? full - song.pickup : full;
    if (b.t1 - b.t0 !== want) throw new Error(`${id}.abc: bar ${b.n} is ${(b.t1 - b.t0) / Q} beats long, not ${want / Q}`);
  });
  if (easy.length && easy.length !== song.bars.length) throw new Error(`${id}.abc: easy chords for ${easy.length} bars, not ${song.bars.length}`);
  song.easy = song.bars.flatMap((b, i) => {
    const toks = easy[i] || ['z'], share = (b.t1 - b.t0) / toks.length, out = [];
    toks.forEach((text, k) => {
      if (text === '.' && k) return void (out.at(-1).dur += share);
      if (!/^([A-G][#b]?m?|z)$/.test(text)) throw new Error(`${id}.abc: can't read the easy chord ${text} in bar ${b.n}`);
      out.push({ t: b.t0 + k * share, dur: share, text });
    });
    return out;
  });
  // words: one syllable (or a hold, _) for each soprano note
  const count = Math.max(...song.phrases.map(p => p.words.length));
  for (let i = 0; i < count; i++) song.verses.push([]);
  song.phrases.forEach((p, i) => {
    const notes = song.voices.S.slice(p.from, song.phrases[i + 1]?.from).filter(x => !x.rest);
    p.t1 = song.phrases[i + 1]?.t ?? song.len;
    if (p.words.length !== count && p.words.length !== 1) throw new Error(`${id}.abc:${p.line + 1}: ${p.words.length} lines of words, not 1 or ${count}`);
    p.refrain = p.words.length === 1 && count > 1;
    song.verses.forEach((verse, vi) => {
      const toks = (p.words[p.refrain ? 0 : vi] || '').match(/_|\*|[^\s\-_*]+-?/g) || [];
      if (toks.length !== notes.length) throw new Error(`${id}.abc:${p.line + 1}: verse ${vi + 1} has ${toks.length} syllables and holds for ${notes.length} notes`);
      toks.forEach((tok, ni) => {
        if (tok === '_') verse.at(-1).end = notes[ni].t, verse.at(-1).notes.push(notes[ni]);
        else if (tok !== '*') {
          const hy = tok.endsWith('-');
          verse.push({ text: (hy ? tok.slice(0, -1) : tok).replace(/~/g, ' ').replace(/'/g, '’'), hyphen: hy || tok.endsWith('\u2011'), t: notes[ni].t, end: notes[ni].t, notes: [notes[ni]], phrase: i });
        }
      });
    });
  });
  for (const verse of song.verses) for (const y of verse) if (y.text.endsWith('\u2011')) { y.text = y.text.slice(0, -1); y.hard = true; }
  return song;
}

// ---- keys ----
// The twelve keys, as a hymnal would write them, and the move from a song's own key to one of them: how many
// letters and how many semitones, so an F sharp in G is written C sharp in D and never D flat.
const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const pc = k => (NAT[LET.indexOf(k[0])] + (k[1] === '#' ? 1 : k[1] === 'b' ? -1 : 0) + 12) % 12;
function shift(from, semis) {
  const key = KEYS[((pc(from) + semis) % 12 + 12) % 12];
  let steps = LET.indexOf(key[0]) - LET.indexOf(from[0]);
  steps += 7 * Math.round((semis * 7 / 12 - steps) / 7);
  return { key, semis, steps };
}
function move(note, sh) {
  if (note.rest) return note;
  const step = note.step + sh.steps, midi = note.midi + sh.semis;
  return { ...note, step, midi, alter: midi - (12 * (Math.floor(step / 7) + 1) + NAT[step % 7]) };
}
const ACC = { '-2': '♭♭', '-1': '♭', 0: '', 1: '♯', 2: '♯♯' };
function moveName(name, sh) {                    // a chord symbol: its root and its bass move, the rest stays
  return name.replace(/([A-G])([#b]?)/g, (_, l, a) => {
    const li = LET.indexOf(l), to = ((li + sh.steps) % 7 + 7) % 7;
    const want = (NAT[li] + (a === '#' ? 1 : a === 'b' ? -1 : 0) + sh.semis) % 12;
    return LET[to] + ACC[((want - NAT[to]) % 12 + 18) % 12 - 6];
  });
}
// The easy view's left hand, in a key: each chord as its root, third and fifth, stacked in that order from F2 to E3 up,
// which is one shape to learn. Where the tune comes down to meet it, the top note goes under the others instead.
function leftHand(song, sh) {
  const tune = song.voices.S.filter(n => !n.rest);
  return song.easy.map(c => {
    if (c.text === 'z') return { ...c, notes: [] };
    const [, l, a, m] = /^([A-G])([#b]?)(m?)$/.exec(c.text), li = LET.indexOf(l);
    const note = move({ step: 21 + li, midi: 48 + NAT[li] + (a === '#' ? 1 : a === 'b' ? -1 : 0) }, sh);
    while (note.midi > 52) { note.midi -= 12; note.step -= 7; } while (note.midi < 41) { note.midi += 12; note.step += 7; }
    const notes = [[0, 0], [2, m ? 3 : 4], [4, 7]].map(([s, h]) => ({ step: note.step + s, midi: note.midi + h, alter: 0 }));
    const low = Math.min(...tune.filter(n => n.t < c.t + c.dur && n.t + n.dur > c.t).map(n => n.midi + sh.semis));
    while (notes.at(-1).midi >= low) { const n = notes.pop(); notes.unshift({ ...n, step: n.step - 7, midi: n.midi - 12 }); }
    for (const n of notes) n.alter = n.midi - (12 * (Math.floor(n.step / 7) + 1) + NAT[n.step % 7]);
    return { ...c, text: moveName(c.text, sh), notes };
  });
}
const spoken = k => k.replace('b', '♭').replace('#', '♯');
const pitchName = n => LET[n.step % 7] + ACC[n.alter] + Math.floor(n.step / 7);

root.ABC = { Q, parse, shift, move, moveName, leftHand, keyAlters, FIFTHS, ORDER, KEYS, NAT, LET, pc, spoken, pitchName };
})(typeof window !== 'undefined' ? window : globalThis);
