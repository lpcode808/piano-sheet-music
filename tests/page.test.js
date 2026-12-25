// Opens the built page in headless Chromium and checks what a person at a music stand would notice:
//   node tests/page.test.js      (needs playwright)
// every song, in every key, view and verse choice, on six screens: the whole song is on the screen, nothing is cut off,
// no two words touch, no slur or verse number runs into anything, every dot is there, no word is split without a
// hyphen, and the notes are big enough to read; then the buttons, the address, printing and playing.
const { chromium } = require('playwright'), path = require('path'), url = 'file://' + path.join(__dirname, '../index.html');
const SCREENS = [['phone', 390, 844], ['phone in a browser', 375, 640], ['tablet', 820, 1180], ['laptop', 1366, 768], ['small phone', 375, 553], ['phone on its side', 750, 331]];
// pixels between staff lines on the smallest piano page, with one verse and with all of them:
// just under what was measured on 2026-12-24 over every verse, so a change that makes the music smaller is noticed
const LEAST = { phone: [3.9, 3.7], 'phone in a browser': [3.5, 3.3], tablet: [7.9, 7.1], laptop: [7.7, 6.6], 'small phone': [3.2, 2.7], 'phone on its side': [3.2, 3] };
const WORDS = { phone: 13, 'phone in a browser': 10.5, tablet: 21, laptop: 21, 'small phone': 9, 'phone on its side': 10.5 };   // the smallest letters in the words view, in pixels
let bad = 0; const ok = (c, s) => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${s}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const open = async (w, h, hash = '') => { const p = await browser.newPage({ viewport: { width: w, height: h } }); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); p.on('console', m => m.type() === 'error' && p.errors.push(m.text())); await p.goto(url + hash); await p.waitForSelector('body[data-ready]'); return p; };
  await Promise.all(SCREENS.map(async ([name, w, h]) => {
    const p = await open(w, h);
    const res = await p.evaluate(async () => {
      const C = window.__carols, sheet = document.getElementById('sheet'), out = [], small = { one: 99, all: 99, words: 99, easy: 99, header: 0 }; let n = 0;
      for (const song of C.songs) for (let semis = -6; semis < 6; semis++) for (const view of ['piano', 'easy', 'lead', 'words']) for (const verse of [...song.verses.keys(), -1]) {
        if (view === 'words' && semis % 3) continue;
        C.S.song = song.id; C.S.view = view; C.S.per[song.id] = { semis, verse, tempo: 100 }; C.setVerse(verse); n++;
        const say = s => out.push(`${song.id} ${semis} ${view} ${verse}: ${s}`), box = sheet.getBoundingClientRect();
        if (view === 'words') {
          for (const l of sheet.querySelectorAll('p')) { const r = l.getBoundingClientRect(); if (r.right > box.right + 1 || r.left < box.left - 1 || r.bottom > box.bottom + 1 || r.top < box.top - 1) { say(`"${l.textContent}" is cut off`); break; } }
          const size = parseFloat(getComputedStyle(sheet.querySelector('.words')).fontSize); small.words = Math.min(small.words, size);
          // the parts of one word are together, or have a hyphen between them
          for (const y of sheet.querySelectorAll('.y[data-h]')) { const a = y.querySelector('span').getBoundingClientRect(), b = y.nextSibling.querySelector('span').getBoundingClientRect(); if (b.left - a.right > size * .06 && !y.querySelector('u')) say(`"${y.querySelector('span').textContent} ${y.nextSibling.querySelector('span').textContent}" has a gap and no hyphen`); }
          continue;
        }
        if (sheet.scrollHeight > sheet.clientHeight + 1) say('has to be scrolled');
        small.header = Math.max(small.header, document.querySelector('.top').offsetHeight); if (view === 'easy' && verse >= 0) small.easy = Math.min(small.easy, C.shown.L.s);
        if (view === 'piano') { const k = verse < 0 ? 'all' : 'one'; small[k] = Math.min(small[k], C.shown.L.s); }
        // everything drawn is inside the page, and nothing in one system touches the next
        let last = -1e9;
        for (const g of sheet.querySelectorAll('.sys')) { const r = g.getBoundingClientRect(); if (r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.right > box.right + 1) say(`a system is cut off (${[r.left - box.left, r.top - box.top, box.right - r.right, box.bottom - r.bottom].map(Math.round)})`); if (r.top < last - 1) say('two systems touch'); last = r.bottom; }
        // no two words, and no two chord names, on one line touch
        const rows = {};
        for (const t of sheet.querySelectorAll('.ly, .chord')) { const r = t.getBoundingClientRect(); (rows[Math.round(r.top) + t.className.baseVal] ||= []).push([r.left, r.right, t.textContent]); }
        const hit = (a, b, d) => a.left < b.right - d && b.left < a.right - d && a.top < b.bottom - d && b.top < a.bottom - d, sp = C.shown.L.s;
        // a letter's box is taller than the letter: words are taken from a little above their small letters to the line they sit on
        for (const g of sheet.querySelectorAll('.sys')) {
          const ly = [...g.querySelectorAll('.ly')].map(t => { const r = t.getBoundingClientRect(), f = C.shown.L.lyr * sp, base = t.getCTM().f + sheet.querySelector('svg').getBoundingClientRect().top; return { left: r.left, right: r.right, top: base - f * .68, bottom: base, s: t.textContent }; });
          for (const sl of g.querySelectorAll('.slur')) { const r = sl.getBoundingClientRect(), w = ly.find(w => hit(r, w, .3)); if (w) say(`a slur runs into "${w.s}"`); }
          const no = [...g.querySelectorAll('.vno')].map(t => t.getBoundingClientRect()), left = sheet.querySelector('.staff rect').getBoundingClientRect().left;
          if (no.some(r => r.left < left + sp * .1)) say(`a verse number is on the line at the left (${no.map(r => ((r.left - left) / sp).toFixed(1))})`);
          if (no.some(r => ly.some(w => hit(r, w, .3)))) say('a verse number touches a word');
          // the treble clef's tail hangs under the staff, where the words and their numbers start
          const clef = g.querySelector('use[href="#m-gClef"]').getBoundingClientRect(), tail = { left: clef.left + sp * .3, right: clef.right - sp * .9, top: clef.top, bottom: clef.bottom }, nos = [...g.querySelectorAll('.vno')].map(t => { const r = t.getBoundingClientRect(), base = t.getCTM().f + sheet.querySelector('svg').getBoundingClientRect().top; return { left: r.left, right: r.right, top: base - C.shown.L.lyr * sp * .62, bottom: base, s: t.textContent }; }), u = [...ly, ...nos].find(w => hit(tail, w, .3));
          if (u) say(`the clef touches "${u.s}"`);
        }
        const dots = sheet.querySelectorAll('use[href="#m-dot"]').length, want = C.shown.L.P.list.filter(n => n.dots && !n.shared).length; if (dots !== want) say(`${dots} dots for ${want} dotted notes and rests`);
        for (const row of Object.values(rows)) { row.sort((a, b) => a[0] - b[0]); for (let i = 1; i < row.length; i++) if (row[i][0] < row[i - 1][1] - .3) say(`"${row[i - 1][2]}" touches "${row[i][2]}"`); }
      }
      return { out: [...new Set(out)], small, n };
    });
    ok(!res.out.length, `${name} ${w}x${h}: ${res.n} pages all fit${res.out.length ? '\n     ' + res.out.slice(0, +process.env.MORE || 12).join('\n     ') + `\n     (${res.out.length})` : ''}`);
    ok(res.small.one >= LEAST[name][0] && res.small.all >= LEAST[name][1], `${name}: the smallest piano page has ${res.small.one.toFixed(1)} px between staff lines with one verse, ${res.small.all.toFixed(1)} with all`);
    ok(res.small.words >= WORDS[name], `${name}: the smallest letters in the words view are ${res.small.words} px`);
    ok(res.small.easy > res.small.one, `${name}: the smallest easy page is larger than the smallest piano one, ${res.small.easy.toFixed(1)} px`); ok(res.small.header <= 58, `${name}: the title fits two lines (${res.small.header} px)`);
    ok(!p.errors.length, `${name}: no errors ${p.errors}`); await p.close();
  }));
  const p = await open(390, 844, '#hark-the-herald-F-lead-2'), S = () => p.evaluate(() => ({ ...window.__carols.S, title: document.title, hash: location.hash, first: document.querySelector('.ly')?.textContent }));
  let s = await S(); ok(s.title === 'Hark! The Herald Angels Sing in F' && s.view === 'lead' && s.first === 'Christ,', `an address opens its song, key, view and verse: ${s.title}`);
  await p.click('#up'); await p.click('#up'); s = await S(); ok(/ in G$/.test(s.title), `+ twice goes up a tone: ${s.title}`);
  await p.click('#keyname'); await p.click('#keys button:text-is("D")'); s = await S(); ok(/ in D$/.test(s.title) && s.hash.includes('-D-'), `the little keyboard picks a key: ${s.hash}`);
  await p.click('#sheet', { position: { x: 200, y: 100 } }); await p.click('.vone'); s = await S(); ok(s.first === 'Hail', `the verse button goes to the next verse: ${s.first}`);
  await p.click('#song'); await p.click('#list button:has-text("Joy")');
  const s0 = await p.evaluate(() => (__carols.setView('piano'), __carols.shown.L.s)); await p.click('#sheet'); await p.waitForTimeout(200);
  const s1 = await p.evaluate(() => [__carols.shown.L.s, document.body.classList.contains('bare')]); ok(s1[1] && s1[0] > s0, `a tap hides the buttons and the music grows: ${s0.toFixed(2)} to ${s1[0].toFixed(2)}`); await p.click('#sheet');
  await p.click('#song'); await p.click('#list button:has-text("Silent")'); s = await S(); ok(/^Silent Night/.test(s.title), `the title opens the list of songs: ${s.title}`);
  await p.reload(); await p.waitForSelector('body[data-ready]'); s = await S(); ok(/^Silent Night/.test(s.title) && s.per['hark-the-herald'].semis === -3, 'a song keeps its key for next time');
  await p.evaluate(() => { __carols.setView('piano'); dispatchEvent(new Event('beforeprint')); }); await p.emulateMedia({ media: 'print' });
  const pdf = await p.pdf({ format: 'Letter', path: process.env.PDF || undefined }); ok((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length === 1, 'prints on one page'); await p.emulateMedia({ media: 'screen' });
  await p.click('#play'); await p.waitForFunction(() => window.__carols.run, null, { timeout: 60000 }); await p.waitForTimeout(1500);
  const lit = await p.evaluate(() => [...document.querySelectorAll('.n.on')].map(e => e.dataset.v).join('')); ok(lit.length === 4, `playing lights the four notes that are sounding: ${lit}`);
  await p.click('#play'); ok(await p.evaluate(() => !window.__carols.run && !document.querySelector('.n.on')), 'and stops'); ok(!p.errors.length, `no errors ${p.errors}`);
  await browser.close(); console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
