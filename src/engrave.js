// Draws a song so that the whole of it fits one screen.
// Everything here is measured in staff spaces (the gap between two staff lines), y downwards. The last step, in
// layout(), is to choose how big a staff space can be: for every possible number of systems it finds the line breaks
// that need the least width, works out how tall that many systems are, and keeps the count that draws largest.
// Needs: abc.js, glyphs.js, and a function measuring text, measure(text, font) -> width in ems.
(function (root) {
'use strict';
const { ABC, GLYPHS: GL } = root, { Q } = ABC;
const HEAD = 1.18, STEM = .12, BEAM = .5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = v => Math.round(v * 100) / 100;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const STAFF = {                                 // bottom line's letter number, clef, where its line is, and where key signs go
  treble: { base: 30, clef: 'gClef', clefY: 3, sharps: [38, 35, 39, 36, 33, 37, 34], flats: [34, 37, 33, 36, 32, 35, 31] },
  bass: { base: 18, clef: 'fClef', clefY: 1, sharps: [24, 21, 25, 22, 19, 23, 20], flats: [20, 23, 19, 22, 18, 21, 17] },
};
const yOf = (step, staff) => 4 - (step - STAFF[staff].base) / 2;
// a length in ticks as a notehead, its dots and its flags or beams
function shape(dur) {
  for (const [n, t] of [[1, 4 * Q], [2, 2 * Q], [4, Q], [8, Q / 2], [16, Q / 4]]) {
    if (dur === t) return { n, dots: 0 };
    if (dur === t * 1.5) return { n, dots: 1 };
  }
  throw new Error(`no single note is ${dur / Q} beats long`);
}
const natural = d => 3.3 * Math.pow(d / Q, .52);   // the space a length likes to have

// ---- one song in one key and one view, before any line breaks ----
function prepare(song, o) {
  const sh = ABC.shift(song.key, o.semis || 0), sig = ABC.keyAlters(sh.key);
  // grand: two staves. pair: two voices on each. The easy view is the tune on one and a chord at a time on the other.
  const grand = o.view !== 'lead', pair = o.view === 'piano', hand = o.view === 'easy' ? ABC.leftHand(song, sh) : [];
  const voices = pair ? ['S', 'A', 'T', 'B'] : ['S'], staffOf = v => v === 'S' || v === 'A' ? 'treble' : 'bass';
  const unitBeat = song.meter[1] === 8 ? Q * 1.5 : Q, notes = [];
  for (const v of voices) for (const n of song.voices[v]) notes.push({ ...ABC.move(n, sh), v, staff: staffOf(v), ...shape(n.dur) });
  for (const c of hand) for (const n of c.notes.length ? c.notes : [{ rest: true }]) notes.push({ ...n, v: 'L', t: c.t, dur: c.dur, staff: 'bass', ...shape(c.dur) });
  // rests that both voices of a staff share are drawn once
  for (const n of notes) if (n.rest && (n.v === 'A' || n.v === 'B') && notes.some(m => m.rest && m.v === (n.v === 'A' ? 'S' : 'T') && m.t === n.t && m.dur === n.dur)) n.hide = true;
  const list = notes.filter(n => !n.hide);
  for (const n of list) {
    if (n.rest) { n.y = 2; n.top = .5; n.bot = 3.5; continue; }
    n.y = yOf(n.step, n.staff);
    n.up = pair ? n.v === 'S' || n.v === 'T' : n.y >= 2;
  }
  // a chord has one stem: it points away from the note furthest from the middle line
  const stacks = hand.map(c => list.filter(n => n.v === 'L' && !n.rest && n.t === c.t)).filter(l => l.length);
  for (const l of stacks) { const up = Math.min(...l.map(n => n.y)) + Math.max(...l.map(n => n.y)) >= 4; for (const n of l) n.up = up; }
  // accidentals: bar by bar on each staff, the two voices together
  for (const b of song.bars) for (const staff of ['treble', 'bass']) {
    const seen = {};
    for (const n of list.filter(n => n.staff === staff && !n.rest && n.t >= b.t0 && n.t < b.t1).sort((x, y) => x.t - y.t)) {
      const was = seen[n.step] ?? sig[n.step % 7];
      if (n.alter !== was && !n.tied) n.acc = { '-2': 'flat2', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'sharp2' }[n.alter];
      seen[n.step] = n.alter;
    }
  }
  // columns: everything that starts together (a chord can change under a held tune, and needs a place of its own)
  const cols = [], names = hand.length ? hand.filter((c, i) => c.notes.length && c.text !== hand[i - 1]?.text) : song.chords.map(c => ({ t: c.t, text: ABC.moveName(c.text, sh) }));
  const chords = o.chords === false ? [] : names.map(({ t, text }) => ({ t, text })), named = chords.map(c => c.t);
  for (const t of [...new Set([...list.map(n => n.t), ...named])].sort((a, b) => a - b)) {
    const c = { t, notes: list.filter(n => n.t === t), l: 0, r: 0 }; if (c.notes.length) c.r = HEAD;
    for (const n of c.notes) { n.col = c; n.dx = 0; }
    for (const staff of ['treble', 'bass']) {
      const [a, b] = c.notes.filter(n => n.staff === staff && !n.rest);
      if (a && b && a.v !== b.v) {
        const gap = b.y - a.y;                   // in spaces: 0 the same note, .5 neighbours
        const same = gap === 0 && (a.n >= 4) === (b.n >= 4) && a.dots === b.dots;
        if (gap <= .5 && !same) b.dx = HEAD - STEM * (gap === .5 ? 1 : 0) + (gap === 0 ? .15 : 0);
        if (same) b.shared = true;
      }
      const here = c.notes.filter(n => n.staff === staff);
      const right = Math.max(0, ...here.map(n => n.dx + (n.rest ? GL[`rest${n.n}`].w : HEAD)));
      for (const n of here) {
        if (n.dots && !n.shared) { n.dotX = right + .35; c.r = Math.max(c.r, n.dotX + .45); }
        if (!n.beam && n.n >= 8 && n.up) c.r = Math.max(c.r, HEAD + .9);
      }
      c.r = Math.max(c.r, right);
      const accs = here.filter(n => n.acc).sort((a, b) => a.y - b.y); let x = -.3, prev = null;
      for (const n of accs) {
        const w = GL[n.acc].w;
        x = prev && n.y - prev.y < 3 ? x - GL[prev.acc].w - .15 : -.3;
        n.accX = x - w; c.l = Math.max(c.l, w - x); prev = n;
      }
    }
    cols.push(c);
  }
  const at = new Map(cols.map((c, i) => [c.t, i]));
  // beams: neighbours shorter than a quarter, within one beat
  const beams = [];
  for (const v of voices) {
    let run = [];
    const close = () => { if (run.length > 1) { const b = { notes: run, up: run[0].up }; if (!pair) b.up = run.reduce((s, n) => s + n.y, 0) / run.length >= 2; for (const n of run) { n.beam = b; n.up = b.up; } beams.push(b); } run = []; };
    for (const n of list.filter(n => n.v === v)) {
      const beat = Math.floor((n.t - song.pickup) / unitBeat);
      if (n.rest || n.n < 8) { close(); continue; }
      if (run.length && run[0].beat !== beat) close();
      n.beat = beat; run.push(n);
    }
    close();
  }
  for (const n of list) if (!n.rest) {
    // two voices share a staff, so stems are short, and shorter still when they point away from it
    const len = pair ? ((n.up ? n.y <= .5 : n.y >= 3.5) ? 2.5 : 3) : 3.5;
    n.tip = n.n === 1 ? n.y : n.up ? Math.min(n.y - len, pair ? 9 : 2) : Math.max(n.y + len, pair ? -9 : 2);
    if (n.n === 16 && !n.beam) n.tip += n.up ? -.6 : .6;
    n.top = Math.min(n.y - .5, n.up ? n.tip : n.y); n.bot = Math.max(n.y + .5, n.up ? n.y : n.tip);
    if (n.acc) n.top = Math.min(n.top, n.y - GL[n.acc].box[3]);
  }
  for (const l of stacks) if (l[0].n > 1) { const tip = l[0].up ? Math.min(...l.map(n => n.tip)) : Math.max(...l.map(n => n.tip)); for (const n of l) { n.tip = tip; n.top = Math.min(n.top, tip); n.bot = Math.max(n.bot, tip); } }
  // words: one lane for each verse shown; a refrain (the same words in every verse) is written once
  const lanes = (o.verses || []).map((vi, k) => ({ vi, words: song.verses[vi].filter(y => !(k > 0 && song.phrases[y.phrase].refrain)) }));
  // slurs: where every verse shown holds a syllable over several notes
  const slurs = [];
  if (lanes.length) for (const y of lanes[0].words) if (y.notes.length > 1 && lanes.every(l => l.words.some(z => z.t === y.t && z.end === y.end) || song.phrases[y.phrase].refrain)) {
    const ns = y.notes.map(n => list.find(m => m.v === 'S' && m.t === n.t));
    slurs.push({ notes: ns });
  }
  return { song, sh, sig, grand, pair, list, cols, at, beams, lanes, chords, slurs };
}

// ---- how far apart the columns are ----
// Walks the columns from bar i to bar j, giving each the room its length likes times f, and never less than its signs,
// words and chord names need. Returns the columns' places, the bar lines' places and the total width.
const NO_GAP = .45;                       // between a verse's number and its first word
const CHORD_GAP = .3;                    // between two chord names, for each staff space of their size
function space(P, i, j, f, T) {
  const { song, cols } = P, x = [], bars = [], t0 = song.bars[i].t0, t1 = song.bars[j - 1].t1;
  const a = P.at.get(t0), ends = T.lanes.map(() => -1e9); let chordEnd = -1e9, pos = 0, b = i, k = a;
  for (; k < cols.length && cols[k].t < t1; k++) {
    const c = cols[k];
    if (c.t === song.bars[b].t0) pos += (k === a ? .55 : .75) + (c.l ? c.l * .8 : 0);
    let at = Math.max(pos, k > a ? 0 : c.l + .3);
    if (k > a) at = Math.max(at, x[k - a - 1] + cols[k - 1].r + c.l + .25);
    else if (T.no) for (const L of T.lanes) { const y = L.get(c.t); if (y && !song.phrases[y.phrase].refrain) at = Math.max(at, .35 + T.no + NO_GAP - prefix(P, i === 0) - y.off); }   // the verse numbers
    T.lanes.forEach((L, n) => { const y = L.get(c.t); if (y) { at = Math.max(at, ends[n] - y.off); } });
    const ch = T.chords.get(c.t); if (ch) at = Math.max(at, chordEnd);
    x.push(at);
    T.lanes.forEach((L, n) => { const y = L.get(c.t); if (y) ends[n] = at + y.off + y.w + y.gap; });
    if (ch) chordEnd = at + ch.w + T.chd * CHORD_GAP;
    const next = cols[k + 1] && cols[k + 1].t < song.len ? cols[k + 1].t : song.len, d = next - c.t;
    pos = at + Math.max(natural(d) * f, c.r + .2);
    if (next === song.bars[b].t1) { pos = Math.max(pos - .35 * f, at + c.r + .45); bars.push(pos); b++; }
  }
  // the last word may reach a little past the last bar line, not off the page
  const over = Math.max(0, chordEnd - T.chd * CHORD_GAP - pos, ...ends.map(e => e - pos - .5));
  return { x, bars, w: pos, over, a };
}
const NO_SIZE = .92;
function textSizes(P, o, lyr, chd) {
  const lanes = P.lanes.map(L => new Map(L.words.map(y => {
    const w = o.measure(y.text, 'lyric') * lyr, held = y.notes.length > 1;
    return [y.t, { ...y, w, off: held ? -.1 : HEAD / 2 - w / 2, gap: y.hyphen ? .75 * lyr * .55 : lyr * .3 }];
  })));
  const no = P.lanes.length > 1 ? Math.max(...P.lanes.map(L => o.measure(`${L.vi + 1}.`, 'lyric'))) * lyr * NO_SIZE : 0;
  return { lanes, no, chords: new Map(P.chords.map(c => [c.t, { ...c, w: o.measure(c.text, 'chord') * chd }])), lyr, chd };
}
const prefix = (P, first) => .3 + 2.75 + .5 + Math.abs(ABC.FIFTHS[P.sh.key]) * .95 + (first ? 2.6 : 0) + .55;

// ---- how tall a system is ----
const SLUR_UNDER = .7;                    // from the middle of a note to the end of a slur below it
function heights(P, i, j, T, o) {
  const { song } = P, t0 = song.bars[i].t0, t1 = song.bars[j - 1].t1, inside = P.list.filter(n => n.t >= t0 && n.t < t1);
  const ext = staff => inside.filter(n => n.staff === staff).reduce((e, n) => [Math.min(e[0], n.top), Math.max(e[1], n.bot)], [0, 4]);
  const tr = ext('treble'), H = {};
  if (P.slurs.some(s => s.notes[0].t >= t0 && s.notes[0].t < t1)) tr[0] = Math.min(tr[0], ...P.slurs.filter(s => s.notes[0].t >= t0 && s.notes[0].t < t1).map(s => Math.min(...s.notes.map(n => n.up ? n.top : n.y - .5)) - 1));
  // where the tune has a staff to itself, a slur hangs under notes whose stems go up, and the words go under it
  if (!P.pair) for (const { notes } of P.slurs) if (notes[0].t >= t0 && notes[0].t < t1 && notes.every(n => n.up)) tr[1] = Math.max(tr[1], Math.max(...notes.map(n => n.y)) + SLUR_UNDER + 1);
  // the treble clef's tail hangs under the staff: words or verse numbers that reach back to it go below it
  const firsts = T.lanes.map(l => [...l.values()].find(y => y.t >= t0 && y.t < t1)).filter(Boolean);
  if (T.no && firsts.length > 1 || firsts.some(y => prefix(P, i === 0) + .3 + y.off < .45 + GL.gClef.w)) tr[1] = Math.max(tr[1], STAFF.treble.clefY - GL.gClef.box[1] - .4);
  H.chord = P.chords.length ? Math.min(tr[0], -.6) - .55 : null;         // the chord names' line
  H.top = H.chord === null ? Math.min(tr[0], -1.5) - .1 : H.chord - T.chd * .74;
  let y = Math.max(tr[1], 4.4) + .35;
  H.words = P.lanes.map((_, k) => y + T.lyr * (.76 + k * 1.12));
  // a system that is all refrain has one line of words, however many verses are shown
  const rows = P.lanes.findLastIndex(L => L.words.some(w => w.t >= t0 && w.t < t1));
  y = rows >= 0 ? H.words[rows] + T.lyr * .26 : y + .6;
  if (P.grand) {
    const ba = ext('bass');
    H.bass = Math.max(y + .3 - Math.min(ba[0], -.4), 7);
    H.bot = H.bass + Math.max(ba[1], 4.3) + .2;
  } else H.bot = Math.max(y, 6);
  return H;
}

// ---- where the lines break ----
// n systems over N bars. First the narrowest the widest one can be; then, among the breaks that stay within a little
// of that, the ones that split the fewest phrases and come out the most even.
function breaks(N, n, w, good) {
  const run = (score, join) => {
    const memo = new Map(), go = (i, k) => {
      if (k === 0) return i === N ? { cost: 0, cut: [] } : null;
      const key = i * 100 + k; if (memo.has(key)) return memo.get(key);
      let best = null;
      for (let j = i + 1; j <= N - k + 1; j++) {
        const c = score(i, j); if (c === Infinity) break;
        const rest = go(j, k - 1); if (!rest) continue;
        const cost = join(c, rest.cost); if (!best || cost < best.cost) best = { cost, cut: [j, ...rest.cut] };
      }
      memo.set(key, best); return best;
    };
    return go(0, n);
  };
  const widest = run(w, Math.max).cost, limit = widest * 1.04;
  return run((i, j) => w(i, j) > limit ? Infinity : (good.has(j) || j === N ? 0 : 10) + (w(i, j) / limit) ** 2, (a, b) => a + b).cut;
}

const KEEP = 1.08;                        // how much larger the notes must get before the bars move to other lines
// o: view ('piano', 'easy' or 'lead'), semis, verses [numbers from 0], chords, width and height in pixels, measure,
//    minSpace and maxSpace (pixels a staff space may be), minLyric (pixels the words may be), keep (the number of
//    systems on the screen now, when only its size has changed)
function layout(song, o) {
  const P = prepare(song, o), N = song.bars.length, least = o.view === 'lead' ? 1.9 : 1.1, chd = P.pair ? 1.75 : 2.15;
  // the bar lines nearest the ends of phrases: a phrase that starts late in a bar leaves its first note or two behind
  const phraseEnds = new Set(song.phrases.map(p => {
    const k = song.bars.findIndex(b => p.t1 > b.t0 && p.t1 <= b.t1), b = song.bars[k];
    return p.t1 - b.t0 >= (b.t1 - b.t0) / 2 ? k + 1 : k;
  }));
  const solve = lyr => {
    const T = textSizes(P, o, lyr, chd), tight = space(P, 0, N, .8, T), barX = [0, ...tight.bars];
    const cost = (i, j) => prefix(P, i === 0) + barX[j] - barX[i];
    let best = null, kept = null;
    for (let n = 1; n <= N; n++) {
      const cut = breaks(N, n, cost, phraseEnds), from = [0, ...cut.slice(0, -1)], sys = from.map((i, k) => ({ i, j: cut[k] }));
      const H = sys.map(({ i, j }) => heights(P, i, j, T, o)), tall = H.reduce((s, h) => s + h.bot - h.top, 0) + (n - 1) * least;
      const wide = Math.max(...sys.map(({ i, j }) => { const m = space(P, i, j, .8, T); return prefix(P, i === 0) + m.w + m.over + .3; }));
      const s = Math.min(o.width / wide, o.height / tall, o.maxSpace || 99);
      const broken = sys.filter(({ j }) => !phraseEnds.has(j) && j < N).length;
      const score = s * (1 - .03 * broken);
      if (o.debug) o.debug({ n, wide, tall, s, score, sys: sys.map(x => x.j).join() });
      const it = { s, score, sys, H, tall, T, n };
      if (!best || score > best.score) best = it;
      if (n === o.keep) kept = it;
    }
    return kept && best.s < kept.s * KEEP ? kept : best;
  };
  let lyr = P.pair ? 2 : 2.15, best = solve(lyr);
  // small screens: the words may grow against the notes until they can be read
  const want = clamp((o.minLyric || 0) / best.s, lyr, lyr * 1.3);
  if (want > lyr + .05) best = solve(lyr = want);
  let { s, sys, H, T } = best;
  if (o.minSpace && s < o.minSpace) s = o.minSpace;
  const W = o.width / s, tallAll = best.tall, room = Math.max(0, o.height / s - tallAll);
  // room left over goes between the systems first, then above and below
  const gap = sys.length > 1 ? least + Math.min(room / (sys.length - .2), 5) : 0;
  let y = Math.max(0, (o.height / s - (tallAll - (sys.length - 1) * least + (sys.length - 1) * gap)) * .4);
  const out = { s, systems: [], W, P, T, lyr, n: sys.length };
  sys.forEach(({ i, j }, k) => {
    const pre = prefix(P, i === 0), inner = W - pre - .1;
    let lo = .2, hi = 12, m;
    for (let q = 0; q < 30; q++) { const f = (lo + hi) / 2; m = space(P, i, j, f, T); if (m.w + m.over > inner) hi = f; else lo = f; }
    m = space(P, i, j, lo, T);
    out.systems.push({ i, j, first: i === 0, last: j === N, pre, m, H: H[k], y: y - H[k].top, y0: y, y1: y + H[k].bot - H[k].top });
    y += H[k].bot - H[k].top + gap;
  });
  out.tall = Math.max(y - gap, 0);
  return out;
}

// ---- drawing ----
function draw(L, o = {}) {
  const { P, T } = L, { song } = P, out = [], cols = [];
  const use = (g, x, y, extra = '') => `<use href="#m-${g}" x="${r2(x)}" y="${r2(y)}"${extra}/>`;
  const rect = (x, y, w, h, c = '') => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}"${c}/>`;
  // letters are set large and scaled down: some browsers round the widths of very small ones
  const text = (cls, x, y, size, str, extra = '') => `<text class="${cls}" transform="translate(${r2(x)} ${r2(y)}) scale(.05)" style="font-size:${r2(size * 20)}px"${extra}>${esc(str)}</text>`;
  for (const S of L.systems) {
    const t0 = song.bars[S.i].t0, t1 = song.bars[S.j - 1].t1, g = [], end = S.pre + S.m.w, X = n => S.pre + S.m.x[P.at.get(n.t) - S.m.a];
    const staves = P.grand ? [['treble', 0], ['bass', S.H.bass]] : [['treble', 0]], foot = staves.at(-1)[1] + 4;
    for (const [name, sy] of staves) {
      const St = STAFF[name], f = ABC.FIFTHS[P.sh.key];
      g.push('<g class="staff">'); for (let l = 0; l < 5; l++) g.push(rect(0, sy + l - .05, end, .1)); g.push('</g>');
      g.push(use(St.clef, .45, sy + St.clefY));
      for (let k = 0; k < Math.abs(f); k++) g.push(use(f > 0 ? 'sharp' : 'flat', 3.55 + k * .95, sy + yOf((f > 0 ? St.sharps : St.flats)[k], name)));
      if (S.first) {
        const x = 3.55 + Math.abs(f) * .95 + .4, [a, b] = song.meter;
        g.push(use('t' + a, x, sy + 1), use('t' + b, x, sy + 3));
      }
    }
    // bar lines stop at each staff, so they never cross the words
    if (P.grand) { g.push(rect(-.08, 0, .16, foot)); const k = foot / GL.brace.box[3]; g.push(`<use href="#m-brace" transform="translate(-1.05 ${r2(foot)}) scale(${r2(Math.min(k * .7, 2.7))} ${r2(k)})"/>`); }
    S.m.bars.forEach((x, k) => {
      const last = S.i + k + 1 === song.bars.length;
      for (const [, sy] of staves) {
        if (last) g.push(rect(S.pre + x - .95, sy, .16, 4), rect(S.pre + x - .5, sy, .5, 4));
        else g.push(rect(S.pre + x - .16, sy, .16, 4));
      }
    });
    if (S.i && song.bars[S.i].n) g.push(text('barno', .1, -1.9, 1.35, String(song.bars[S.i].n)));
    // beams come first: they decide how long their stems are
    for (const b of P.beams) {
      if (b.notes[0].t < t0 || b.notes[0].t >= t1) continue;
      const ns = b.notes, d = b.up ? -1 : 1, sx = n => X(n) + n.dx + (b.up ? HEAD - STEM / 2 : STEM / 2);
      const x0 = sx(ns[0]), x1 = sx(ns.at(-1)), slope = clamp((ns.at(-1).y - ns[0].y) * .4, -1, 1) / (x1 - x0);
      const need = P.pair ? 2.35 : 2.9, y0 = d * Math.max(...ns.map(n => d * (n.y - slope * (sx(n) - x0)) + need + (ns.some(m => m.n === 16) ? .25 : 0)));
      const at = x => y0 + slope * (x - x0), off = offY(ns[0], S);
      const bar = (xa, xb, lvl) => { const ya = at(xa) - d * lvl * .75 + off, yb = at(xb) - d * lvl * .75 + off, h = -d * BEAM; g.push(`<path d="M${r2(xa)} ${r2(ya)}L${r2(xb)} ${r2(yb)}V${r2(yb + h)}L${r2(xa)} ${r2(ya + h)}Z"/>`); };
      bar(x0 - STEM / 2, x1 + STEM / 2, 0);
      ns.forEach((n, k) => {
        n.beamTip = at(sx(n));
        if (n.n !== 16) return;
        const nx = ns[k + 1], pv = ns[k - 1];
        if (nx && nx.n === 16) bar(sx(n) - STEM / 2, sx(nx) + STEM / 2, 1);
        else if (!(pv && pv.n === 16)) bar(pv ? sx(n) - 1.1 : sx(n) - STEM / 2, pv ? sx(n) + STEM / 2 : sx(n) + 1.1, 1);
      });
    }
    for (const n of P.list) {
      if (n.t < t0 || n.t >= t1) continue;
      const x = X(n) + n.dx, off = offY(n, S), y = n.y + off, h = [];
      if (n.rest) { g.push(use(`rest${n.n}`, x, off + (n.n === 1 ? 1 : 2))); if (n.dotX) g.push(use('dot', X(n) + n.dotX, off + 1.5)); continue; }
      for (let l = -1; l >= n.y; l--) h.push(rect(x - .38, off + l - .08, HEAD + .76, .16));
      for (let l = 5; l <= n.y; l++) h.push(rect(x - .38, off + l - .08, HEAD + .76, .16));
      if (n.n > 1) { const tip = off + (n.beam ? n.beamTip : n.tip), a = y + (n.up ? -.17 : .17); h.push(rect(n.up ? x + HEAD - STEM : x, Math.min(a, tip), STEM, Math.abs(tip - a))); }
      if (n.n >= 8 && !n.beam) h.push(use(`flag${n.n}${n.up ? 'u' : 'd'}`, n.up ? x + HEAD - STEM : x, off + n.tip));
      if (!n.shared) h.push(use(n.n === 1 ? 'whole' : n.n === 2 ? 'half' : 'black', x, y));
      if (n.acc) h.push(use(n.acc, X(n) + n.accX, y));
      if (n.dotX) h.push(use('dot', X(n) + n.dotX, y + (Number.isInteger(n.y) ? (n.up || !P.pair ? -.5 : .5) : 0)));
      g.push(`<g class="n" data-t="${n.t}" data-e="${n.t + n.dur}" data-v="${n.v}">${h.join('')}</g>`);
      if (n.tie) { const m = P.list.find(m => m.v === n.v && m.t === n.t + n.dur); const xb = m && m.t < t1 ? X(m) : end; g.push(curve(x + HEAD + .1, xb - .1, y + (n.up ? -.6 : .6), y + (n.up ? -.6 : .6), n.up ? -.7 : .7)); }
    }
    for (const sl of P.slurs) {
      const ns = sl.notes; if (ns[0].t < t0 || ns[0].t >= t1) continue;
      const over = P.pair || !ns.every(n => n.up), here = ns.filter(n => n.t < t1), e = n => {
        const tip = n.beam ? n.beamTip : n.tip; return over ? (n.up ? tip - .45 : n.y - .85) : n.y + SLUR_UNDER; };
      const xa = X(ns[0]) + (over && ns[0].up ? HEAD : HEAD / 2), lastN = here.at(-1), xb = here.length < ns.length ? end : X(lastN) + (over && lastN.up ? HEAD : HEAD / 2);
      const d = over ? -1 : 1, ya = e(ns[0]), yb = e(lastN), mid = here.slice(1, -1).map(e), peak = mid.length ? Math.max(...mid.map(v => d * v)) - Math.max(d * ya, d * yb) : 0;
      g.push(curve(xa, xb, ya, yb, d * (clamp((xb - xa) * .12, .55, over ? 1.1 : .8) + Math.max(0, peak))));
    }
    for (const [t, c] of T.chords) if (t >= t0 && t < t1) g.push(text('chord', X(c), S.H.chord, T.chd, c.text));
    // the verse numbers stand in a column, just left of the word that starts furthest left
    const firsts = T.lanes.map(l => [...l.values()].find(y => y.t >= t0 && y.t < t1)), noX = Math.min(S.pre - .3, ...firsts.filter(Boolean).map(w => X(w) + w.off - NO_GAP));
    T.lanes.forEach((lane, k) => {
      const ws = [...lane.values()].filter(y => y.t >= t0 && y.t < t1), yb = S.H.words[k], many = T.lanes.length > 1;
      ws.forEach((w, q) => {
        const x = X(w) + w.off, nx = ws[q + 1], xe = x + w.w, stop = nx ? X(nx) + nx.off : end;
        g.push(text('ly', x, yb, T.lyr, w.text));
        if (w.hyphen) { const hw = T.lyr * .26, room = stop - xe, n = Math.max(1, Math.floor(room / 7)); if (!nx) g.push(rect(xe + .2, yb - T.lyr * .25, hw, .16)); else if (room > hw * 1.25) for (let h = 0; h < n; h++) g.push(rect(xe + room * (h + .5) / n - hw / 2, yb - T.lyr * .25, hw, .16)); }
        else if (w.notes.length > 1) { const ln = w.notes.at(-1), to = Math.min(ln.t < t1 ? X(ln) + HEAD : end, stop - .3); if (to - xe > 1.5) g.push(rect(xe + .25, yb - .02, to - xe - .25, .12)); }
        if (q === 0 && many && !song.phrases[w.phrase].refrain) g.push(text('vno', noX, yb, T.lyr * NO_SIZE, `${P.lanes[k].vi + 1}.`, ' text-anchor="end"'));
      });
    });
    out.push(`<g class="sys" transform="translate(0 ${r2(S.y)})">${g.join('')}</g>`);
    for (let k = 0; k < S.m.x.length; k++) cols.push({ t: P.cols[S.m.a + k].t, x: S.pre + S.m.x[k], y0: S.y + S.H.top, y1: S.y + S.H.bot });
  }
  return { body: out.join(''), cols };
}
const offY = (n, S) => n.staff === 'bass' ? S.H.bass : 0;
function curve(x0, x1, y0, y1, h) {               // a slur or tie: thin at its ends, thicker in the middle
  const w = x1 - x0, a = x0 + w * .22, b = x1 - w * .22, t = .2 * Math.sign(h);
  return `<path class="slur" d="M${r2(x0)} ${r2(y0)}C${r2(a)} ${r2(y0 + h * 1.25)} ${r2(b)} ${r2(y1 + h * 1.25)} ${r2(x1)} ${r2(y1)}C${r2(b)} ${r2(y1 + h * 1.25 + t)} ${r2(a)} ${r2(y0 + h * 1.25 + t)} ${r2(x0)} ${r2(y0)}Z"/>`;
}
// The whole page as one <svg>, with the outlines it uses. o: as layout's.
function svg(song, o) {
  const inset = o.view === 'lead' ? 0 : 1.1;     // room for the brace, in spaces: taken off the width before measuring
  let L = layout(song, o);
  if (inset) L = layout(song, { ...o, width: o.width - inset * L.s });
  const D = draw(L), h = Math.max(o.height, L.tall * L.s);
  const used = new Set([...D.body.matchAll(/#m-(\w+)/g)].map(m => m[1])), id = o.id || 'm';
  const defs = [...used].map(k => `<path id="${id}-${k}" d="${GL[k].d}"/>`).join('');
  const html = `<svg xmlns="http://www.w3.org/2000/svg" class="score" width="${r2(o.width)}" height="${r2(h)}" viewBox="${-inset} 0 ${r2(o.width / L.s)} ${r2(h / L.s)}" role="img" aria-label="${esc(song.title)}, sheet music in ${ABC.spoken(L.P.sh.key)}"><defs>${defs}</defs><rect class="now" width="0" height="0" rx=".5"/>${id === 'm' ? D.body : D.body.replace(/#m-/g, `#${id}-`)}</svg>`;
  return { html, cols: D.cols, L, inset };
}
root.Engrave = { svg, layout, draw, prepare };
})(typeof window !== 'undefined' ? window : globalThis);
