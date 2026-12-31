// The page: what is chosen, drawing it to fit, and playing it.
(function () {
'use strict';
const { ABC, Engrave, Instruments } = window, $ = id => document.getElementById(id), root = document.documentElement, { Q } = ABC;
const songs = window.SONGS.map(([id, text]) => ABC.parse(text, id)), byId = Object.fromEntries(songs.map(s => [s.id, s]));
const sheet = $('sheet');

// ---- what is chosen: kept between visits, and in the address so a song can be sent in the key it's wanted in ----
const VIEWS = ['piano', 'easy', 'lead', 'words'], S = { song: songs[0].id, view: 'piano', chords: true, dark: null, per: {} };   // dark: null follows the device
const near = d => ((d + 6) % 12 + 12) % 12 - 6;  // the nearest way to a key: down 6 to up 5 semitones
const stepsTo = (id, key) => near(ABC.KEYS.indexOf(key) - ABC.pc(byId[id].key));
const mine = id => S.per[id] ||= { semis: 0, verse: 0, tempo: 100 };
// An earlier visit's choices, taken one at a time, so one that can't be read doesn't stop the page. A key is kept by
// its name: how far it is from the usual one changes if a song's usual key does.
function recall() {
  let was = null; try { was = JSON.parse(localStorage.getItem('carols')); } catch { /* private window */ }
  if (!was || typeof was !== 'object') return;
  if (Object.hasOwn(byId, was.song)) S.song = was.song;
  if (VIEWS.includes(was.view)) S.view = was.view;
  if (typeof was.chords === 'boolean') S.chords = was.chords;
  if (typeof was.dark === 'boolean') S.dark = was.dark;
  for (const { id, verses } of songs) {
    const w = was.per?.[id], me = mine(id); if (!w || typeof w !== 'object') continue;
    if (ABC.KEYS.includes(w.key)) me.semis = stepsTo(id, w.key); else if (Number.isInteger(w.semis)) me.semis = near(w.semis);
    if (Number.isInteger(w.verse) && w.verse >= -1 && w.verse < verses.length) me.verse = w.verse;
    if (w.tempo >= 60 && w.tempo <= 140) me.tempo = +w.tempo;
  }
}
function fromHash() {                            // #hark-the-herald-F-lead-2
  const h = location.hash.slice(1), id = Object.keys(byId).find(id => h === id || h.startsWith(id + '-'));
  if (!id) return;
  const [key, view, verse] = h.slice(id.length + 1).replace('%23', '#').split('-'), flat = { 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' }[key] || key;
  S.song = id; const me = mine(id);
  if (ABC.KEYS.includes(flat)) me.semis = stepsTo(id, flat);
  if (VIEWS.includes(view)) S.view = view;
  if (verse) me.verse = verse === 'all' ? -1 : Math.min(byId[id].verses.length, Math.max(1, parseInt(verse) || 1)) - 1;
}
const keyOf = id => ABC.shift(byId[id].key, mine(id).semis).key;
function keep() {
  const per = Object.fromEntries(Object.entries(S.per).map(([id, { verse, tempo }]) => [id, { key: keyOf(id), verse, tempo }]));
  try { localStorage.setItem('carols', JSON.stringify({ ...S, per })); } catch { /* private window */ }
  const me = mine(S.song);
  try { history.replaceState(null, '', `#${S.song}-${keyOf(S.song)}-${S.view}-${me.verse < 0 ? 'all' : me.verse + 1}`); } catch { /* framed */ }
}

// ---- measuring text ----
const pen = document.createElement('canvas').getContext('2d'), widths = new Map();
const FONT = { lyric: '400 100px "Carol Roman", Georgia, serif', chord: '680 100px "Carol Sans", "Carol Signs", sans-serif' };
const measure = (text, font) => { const k = font + text; if (!widths.has(k)) { pen.font = FONT[font]; widths.set(k, pen.measureText(text).width / 100); } return widths.get(k); };

// ---- drawing ----
let shown = null;                                // what is on the screen: { cols, L, inset } or the words
const versesOf = (song, me) => me.verse < 0 ? song.verses.map((_, i) => i) : [Math.min(me.verse, song.verses.length - 1)];
function draw() {
  const song = byId[S.song], me = mine(S.song), cs = getComputedStyle(sheet);
  const width = sheet.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), height = sheet.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (width < 50 || height < 50) return;
  if (S.view === 'words') { shown = words(song, me, width, height, sheet); sheet.classList.remove('scrolls'); return mark(true); }
  // hiding the buttons gives the same page more room: the notes grow, and the bars stay on their lines unless moving
  // them makes the notes much larger. Showing the buttons again puts them back.
  const what = [S.song, S.view, me.semis, me.verse, S.chords].join(), keep = shown?.what === what ? shown.keep : 0;
  shown = Engrave.svg(song, { view: S.view, semis: me.semis, verses: versesOf(song, me), chords: S.chords, width, height, measure, minSpace: 2, maxSpace: 13, minLyric: 11, keep });
  shown.what = what; shown.keep = keep || shown.L.n;
  sheet.innerHTML = shown.html;
  sheet.classList.toggle('scrolls', shown.L.tall * shown.L.s > height + 1);
  shown.notes = [...sheet.querySelectorAll('.n')].map(el => ({ el, t: +el.dataset.t, e: +el.dataset.e }));
  mark(true);
}
// The words, as large as fits: the verses one under another, or side by side where that lets them be larger.
function words(song, me, width, height, into, most = 60) {
  const vs = versesOf(song, me), sh = ABC.shift(song.key, me.semis), box = document.createElement('div'); box.className = 'words'; into.replaceChildren(box);
  const fill = across => {
    const inner = document.createElement('div'); inner.className = 'vs'; inner.style.gridTemplateColumns = `repeat(${across}, max-content)`;
    vs.forEach((vi, k) => {
      const v = document.createElement('div'), verse = song.verses[vi], lines = document.createElement('div'); v.className = 'v';
      const no = document.createElement('span'); no.className = 'no'; no.textContent = vi + 1; no.hidden = vs.length < 2;
      // every verse has the same chords, so they are written once; verses beside the first leave the same room
      const withChords = S.chords && k === 0, room = S.chords && k < across;
      if (room && vs.length > 1) no.style.paddingTop = '.85em';
      song.phrases.forEach((p, pi) => {
        const line = document.createElement('p');
        const ys = verse.filter(y => y.phrase === pi);
        ys.forEach((y, i) => {
          const el = document.createElement('span'), b = document.createElement('span'), next = verse[verse.indexOf(y) + 1]; el.className = 'y'; if (y.hyphen && i < ys.length - 1) el.dataset.h = ''; el.dataset.t = y.t; el.dataset.e = next ? next.t : song.len;
          if (room) { const c = document.createElement('i'), from = i ? y.t : p.t; if (withChords) c.textContent = song.chords.filter(c => c.t >= from && c.t < (next && ys[i + 1] ? next.t : p.t1)).map(c => ABC.moveName(c.text, sh)).join(' '); el.append(c); }
          b.textContent = y.text + (y.hard ? '-' : '') + (y.hyphen || i === ys.length - 1 ? '' : '\u00a0'); el.append(b); line.append(el);
        });
        lines.append(line);
      });
      v.append(no, lines); inner.append(v);
    });
    box.replaceChildren(inner);
    let lo = 4, hi = most;                       // the largest size that fits
    for (let i = 0; i < 12; i++) { const f = (lo + hi) / 2; box.style.fontSize = f + 'px'; if (inner.offsetHeight <= height && inner.offsetWidth <= width) lo = f; else hi = f; }
    return Math.floor(lo * 4) / 4;
  };
  let size = 0, across = 1;
  for (let n = 1; n <= (width > height ? vs.length : 1); n++) { const f = fill(n); if (f > size * 1.05) { size = f; across = n; } }
  fill(across); box.style.fontSize = size + 'px';
  // a word its chords have pulled apart gets its hyphen back, or is closed up where there's no room for one
  for (const el of box.querySelectorAll('.y[data-h]')) {
    const gap = el.getBoundingClientRect().width - el.lastChild.getBoundingClientRect().width;
    if (gap < size * .26) { if (gap > 0) el.style.marginRight = -gap + 'px'; continue; }
    const h = document.createElement('u'); h.textContent = '-'; h.style.left = el.lastChild.offsetWidth + gap / 2 + 'px'; el.append(h);
  }
  const lines = Math.ceil(vs.length / across) * song.phrases.length;
  box.style.setProperty('--air', Math.max(0, Math.min((height - box.firstChild.offsetHeight) / lines * .8, size * .55)) + 'px');
  return { notes: [...box.querySelectorAll('.y')].map(el => ({ el, t: +el.dataset.t, e: +el.dataset.e })), cols: null, box };
}

// ---- the buttons ----
const BLACK = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };   // where each black key sits, in white keys from the left
const keyEls = ABC.KEYS.map((k, i) => {
  const b = document.createElement('button'), black = i in BLACK; b.className = black ? 'k' : 'w'; b.textContent = ABC.spoken(k);
  if (black) b.style.left = `${BLACK[i] / 7 * 100}%`;
  b.onclick = () => setKey(stepsTo(S.song, k));
  return b;
});
$('keys').append(...keyEls);
const credit = (song, what) => (song.credits.find(c => c.startsWith(what + ': ')) || '').slice(what.length + 2);
const say = msg => { $('status').textContent = msg; };
function setBare(on) {
  const was = document.body.classList.contains('bare'), now = document.body.classList.toggle('bare', on);
  if (now !== was) say(now ? 'Controls hidden' : 'Controls shown');
}
function buttons() {
  const song = byId[S.song], me = mine(S.song), sh = ABC.shift(song.key, me.semis);
  document.title = `${song.title} in ${ABC.spoken(sh.key)}`;
  $('song').querySelector('span').textContent = song.title;
  $('song').setAttribute('aria-label', `Song: ${song.title}, open songs and settings`);
  for (const b of $('view').children) b.setAttribute('aria-pressed', b.dataset.view === S.view);
  $('keyname').innerHTML = `<small>Key</small>${ABC.spoken(sh.key)}`;
  $('keyname').setAttribute('aria-label', `Key of ${ABC.spoken(sh.key)}. Choose another`);
  keyEls.forEach((b, i) => { b.setAttribute('aria-pressed', ABC.KEYS[i] === sh.key); b.classList.toggle('home', ABC.KEYS[i] === song.key); b.setAttribute('aria-label', `${ABC.spoken(ABC.KEYS[i])}${ABC.KEYS[i] === song.key ? ', the usual key' : ''}`); });
  const tune = song.voices.S.filter(n => !n.rest).map(n => ABC.move(n, sh)).sort((a, b) => a.midi - b.midi), name = n => `<b>${ABC.pitchName(n)}</b>`;
  const range = `Tune ${name(tune[0])} to ${name(tune.at(-1))} · usual key ${ABC.spoken(song.key)}`;   // how high people will have to sing
  $('range').innerHTML = range;
  $('about').innerHTML = `<span></span><span>${range}</span>`; $('about').firstChild.textContent = credit(song, 'Tune');
  const n = song.verses.length, next = me.verse < 0 ? 0 : me.verse + 1 < n ? me.verse + 1 : -1, v = $('verse');
  const at = v.contains(document.activeElement) && document.activeElement.dataset.v;   // stay on the button that was pressed
  v.innerHTML = `<button class="vnext vone" aria-label="${me.verse < 0 ? 'All verses' : 'Verse ' + (me.verse + 1)}. Show ${next < 0 ? 'all verses' : 'verse ' + (next + 1)}">${me.verse < 0 ? 'All verses' : 'Verse ' + (me.verse + 1)}</button><div class="seg vall">${[...Array(n).keys(), -1].map(i => `<button data-v="${i}" aria-pressed="${i === me.verse}" aria-label="${i < 0 ? 'All verses' : 'Verse ' + (i + 1)}">${i < 0 ? 'All' : i + 1}</button>`).join('')}</div>`;
  v.querySelector('.vone').onclick = () => setVerse(next);
  for (const b of v.querySelectorAll('[data-v]')) b.onclick = () => setVerse(+b.dataset.v);
  if (at !== false) v.querySelector(at === undefined ? '.vone' : `[data-v="${at}"]`)?.focus();
}
function refresh() { buttons(); draw(); keep(); }
function setKey(semis) { stop(); mine(S.song).semis = near(semis); refresh(); say(`Key of ${ABC.spoken(keyOf(S.song))}`); }
function setVerse(i) { mine(S.song).verse = i; refresh(); say(i < 0 ? 'All verses' : `Verse ${i + 1}`); }
function setView(v) { S.view = v; refresh(); }
function setSong(id) { stop(); S.song = id; refresh(); warm(); say(`${byId[id].title}, key of ${ABC.spoken(keyOf(id))}`); }
const beside = d => songs[(songs.findIndex(s => s.id === S.song) + d + songs.length) % songs.length].id;
function pick(open) { $('pick').classList.toggle('open', open); $('keyname').setAttribute('aria-expanded', open); }
$('down').onclick = () => setKey(mine(S.song).semis - 1);
$('up').onclick = () => setKey(mine(S.song).semis + 1);
$('picked').onclick = () => pick(false);
$('keyname').onclick = () => pick(!$('pick').classList.contains('open'));
for (const b of $('view').children) b.onclick = () => setView(b.dataset.view);
const book = $('book');
$('song').onclick = () => {
  $('list').replaceChildren(...songs.map(s => {
    const b = document.createElement('button'), t = document.createElement('b'), c = document.createElement('span'), k = document.createElement('em');
    const w = credit(s, 'Words'), tu = credit(s, 'Tune'), key = ABC.spoken(keyOf(s.id));
    t.textContent = s.title; c.textContent = `${w} · ${tu}`; k.textContent = key;
    const parts = [`${s.title}, key of ${key}`];
    if (w) parts.push(`Words: ${w.replace(/\.$/, '')}`);
    if (tu) parts.push(`Tune: ${tu.replace(/\.$/, '')}`);
    b.setAttribute('aria-label', parts.join('. '));
    b.setAttribute('aria-current', s.id === S.song); b.autofocus = s.id === S.song; b.append(t, c, k); b.onclick = () => { book.close(); setSong(s.id); };
    return b;
  }));
  $('tempo').value = mine(S.song).tempo; percent(); $('chords').checked = S.chords; $('night').checked = isDark(); book.showModal();
};
$('done').onclick = () => book.close();
book.onclick = e => { if (e.target === book) book.close(); };
const percent = () => { $('percent').textContent = $('tempo').value + '%'; };
$('tempo').oninput = e => { stop(); mine(S.song).tempo = +e.target.value; percent(); keep(); };
$('chords').onchange = e => { S.chords = e.target.checked; refresh(); };
// the page is as dark as the device until someone chooses
const device = matchMedia('(prefers-color-scheme: dark)'), isDark = () => S.dark ?? (root.dataset.theme ? root.dataset.theme === 'dark' : device.matches);
const light = () => { const d = isDark(); root.classList.toggle('night', d); document.querySelector('meta[name=theme-color]').content = d ? '#13100c' : '#fdfdfb'; };
device.addEventListener('change', light);
$('night').onchange = e => { S.dark = e.target.checked; light(); keep(); };
// a button that was clicked lets go, so Space plays; one that was reached with Tab keeps its place
document.addEventListener('click', e => { if (e.detail) e.target.closest?.('button')?.blur(); }, true);

// a tap hides the buttons, a swipe changes the song; two fingers make the page bigger, and one then moves it about
let down = null;
const view = window.visualViewport, big = () => !!view && view.scale > 1.02;
const fingers = () => { sheet.style.touchAction = big() ? 'auto' : 'pan-y pinch-zoom'; };
view?.addEventListener('resize', fingers); fingers();
sheet.addEventListener('pointerdown', e => { down = e.isPrimary ? { x: e.clientX, y: e.clientY } : null; });
sheet.addEventListener('pointerup', e => {
  if (!down) return;
  const dx = e.clientX - down.x, dy = e.clientY - down.y; down = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) return big() ? undefined : setSong(beside(dx < 0 ? 1 : -1));
  if (Math.hypot(dx, dy) > 10) return;
  if ($('pick').classList.contains('open')) return pick(false);
  setBare();
});
sheet.addEventListener('pointercancel', () => { down = null; });
document.addEventListener('keydown', e => {
  if (book.open || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === ' ' && e.target.tagName !== 'BUTTON') toggle();
  else if (k === 'ArrowUp') setKey(mine(S.song).semis + 1);
  else if (k === 'ArrowDown') setKey(mine(S.song).semis - 1);
  else if (k === 'ArrowRight' || k === 'PageDown') setSong(beside(1));
  else if (k === 'ArrowLeft' || k === 'PageUp') setSong(beside(-1));
  else if (k === '0') setVerse(-1);
  else if (/^[1-9]$/.test(k) && +k <= byId[S.song].verses.length) setVerse(+k - 1);
  else if (k === 'f' || k === 'Escape') setBare(k === 'f' ? undefined : false);
  else return;
  e.preventDefault();
});

// ---- printing: what is on the screen, laid out for a sheet of paper ----
function forPaper() {
  const song = byId[S.song], me = mine(S.song), p = $('print'), by = song.credits;
  p.innerHTML = `<h1></h1><div class="by"><span></span><span></span></div>`;
  p.querySelector('h1').textContent = song.title; [...p.querySelectorAll('span')].forEach((s, i) => { s.textContent = i ? by.slice(1).join('. ') : by[0]; });
  if (S.view === 'words') {                      // sized on a sheet out of sight: what isn't shown can't be measured
    const paper = document.createElement('div'); paper.className = 'paper'; document.body.append(paper);
    p.append(words(song, me, 716, 880, paper, 26).box); return paper.remove();
  }
  p.insertAdjacentHTML('beforeend', Engrave.svg(song, { id: 'p', view: S.view, semis: me.semis, verses: versesOf(song, me), chords: S.chords, width: 716, height: 880, measure, maxSpace: 9 }).html);
}
addEventListener('beforeprint', forPaper);
$('printit').hidden = window.self !== window.top;   // a page inside another can't open the print box
$('printit').onclick = () => { book.close(); print(); };

// ---- playing ----
// The piano is the shared one from Audio in the Cloud (vendor/instruments.js): every note computed, no recordings.
let ac = null, piano = null, run = null, warming = 0;
function audio() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }
  Instruments.rate(ac.sampleRate);
  const out = ac.createGain(); out.gain.value = 1.5; const lim = ac.createDynamicsCompressor(); lim.threshold.value = -6; lim.ratio.value = 12; lim.attack.value = .002; lim.release.value = .15;
  out.connect(lim).connect(ac.destination);
  piano = Instruments.piano.create(ac, { out, seed: 12 });
}
const reach = () => { const song = byId[S.song], d = mine(S.song).semis, m = [...Object.values(song.voices).flat().filter(n => !n.rest).map(n => n.midi + d), ...ABC.leftHand(song, ABC.shift(song.key, d)).flatMap(c => c.notes.map(n => n.midi))]; return [Math.min(...m), Math.max(...m)]; };
// the notes are worked out a few at a time while nothing else is happening, so Play usually starts at once
function warm(then) {
  const me = ++warming, [lo, hi] = reach();
  const go = () => {
    if (me !== warming) return;
    audio();
    const done = Instruments.piano.warm(then ? 40 : 1, lo, hi);
    if (then) $('play').style.setProperty('--ready', done ? 0 : Instruments.piano.progress(lo, hi));
    if (done) return void (then && then());
    then ? setTimeout(go) : window.requestIdleCallback ? requestIdleCallback(go, { timeout: 200 }) : setTimeout(go, 60);
  };
  go();
}
const VEL = { S: .62, A: .4, T: .42, B: .5 };
function start() {
  const song = byId[S.song], me = mine(S.song);
  const spt = 60 / (song.bpm * me.tempo / 100) / song.beat, ev = [];
  for (const v of ['S', 'A', 'T', 'B']) for (const n of song.voices[v]) {        // the tune first: tune is how long it holds a note
    if (n.rest) continue;
    const midi = n.midi + me.semis;
    if (n.tied) { const e = ev.findLast(e => e.midi === midi && e.t < n.t); e.dur = Math.max(e.dur, n.t + n.dur - e.t); continue; }   // held on, not struck again
    const twin = ev.find(e => e.t === n.t && e.midi === midi);
    if (twin) { twin.dur = Math.max(twin.dur, n.dur); twin.vel = Math.max(twin.vel, VEL[v]); } else ev.push({ t: n.t, midi, dur: n.dur, vel: VEL[v], tune: v === 'S' && n.dur });
  }
  for (const c of ABC.leftHand(song, ABC.shift(song.key, me.semis))) for (const n of c.notes) ev.push({ t: c.t, midi: n.midi, dur: c.dur, vel: .36, hand: true });   // the easy view's left hand
  ev.sort((a, b) => a.t - b.t || a.midi - b.midi);
  const at = ac.currentTime + .12, r = run = { song, spt, at, i: 0, ev, end: at + song.len * spt };
  document.body.classList.add('playing'); $('play').setAttribute('aria-label', 'Stop');
  const pump = () => {
    if (run !== r) return;
    while (r.i < ev.length && r.at + ev[r.i].t * spt < ac.currentTime + .4) {
      const e = ev[r.i++], easy = S.view === 'easy';
      const dur = e.hand ? easy && e.dur : easy || S.view === 'lead' ? e.tune : e.dur;   // what the view shows, also when it's changed halfway
      if (dur) { piano.note(r.at + e.t * spt, e.midi, e.vel, dur * spt * .97 + (e.t + dur >= song.len ? .9 : .02)); e.played = true; }
    }
    if (ac.currentTime > r.end + .8) return stop(false);
    r.timer = setTimeout(pump, 60);
  };
  pump(); follow();
}
function follow() { if (!run) return; mark(); requestAnimationFrame(follow); }
let marked = -1;
function mark(force) {                           // light the notes that are sounding, and the place in the line
  if (!shown) return;
  const t = run ? Math.floor((ac.currentTime - (ac.outputLatency || 0) - run.at) / run.spt) : -1;
  if (t === marked && !force) return; marked = t;
  for (const n of shown.notes) { const on = t >= n.t && t < n.e; if (on !== !!n.on || force) { n.on = on; n.el.classList.toggle('on', on); } }
  if (!shown.cols) return;
  const c = t < 0 || (run && t >= run.song.len) ? null : shown.cols.findLast(c => c.t <= t), box = sheet.querySelector('.now');
  if (!c) return void box.setAttribute('width', 0);
  for (const [k, v] of Object.entries({ x: c.x - .55, y: c.y0 - .3, width: 2.3, height: c.y1 - c.y0 + .6 })) box.setAttribute(k, v);
}
function stop(quiet = true) {
  warming++; $('play').style.setProperty('--ready', 0); wait(false);
  if (!run) return;
  clearTimeout(run.timer); run = null; if (quiet) piano.stopAll(ac.currentTime);
  document.body.classList.remove('playing'); $('play').setAttribute('aria-label', 'Play'); mark(true);
}
let waiting = false;                             // Play was pressed and the notes aren't ready yet
function wait(on) { waiting = on; document.body.classList.toggle('waiting', on); if (!run) $('play').setAttribute('aria-label', on ? 'Getting the piano ready. Stop' : 'Play'); }
function toggle() {
  pick(false);
  if (run || waiting) return stop();
  audio(); ac.resume(); wait(true); warm(() => { wait(false); start(); });
}
$('play').onclick = toggle;

// ---- a music stand doesn't go dark ----
let lock = null;
const awake = async () => { try { if (document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed here */ } };
document.addEventListener('visibilitychange', awake); document.addEventListener('pointerdown', () => { if (!lock || lock.released) awake(); });

recall(); fromHash(); light();
addEventListener('hashchange', () => { stop(); fromHash(); refresh(); });
Promise.all(['16px "Carol Roman"', '16px "Carol Bold"', '680 16px "Carol Sans"', '680 16px "Carol Signs"'].map((f, i) => document.fonts.load(f, i === 3 ? '♭♯' : 'A'))).catch(() => {}).then(() => {
  refresh(); awake();
  new ResizeObserver(() => draw()).observe(sheet);
  setTimeout(() => { if (!warming) warm(); }, 1200);
  document.body.dataset.ready = '1';
});
window.__carols = { S, songs, setSong, setKey, setVerse, setView, get shown() { return shown; }, get run() { return run; }, start: toggle, stop, reach };
})();
