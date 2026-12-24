// Opens the built page in headless Chromium and checks what a person at a music stand would notice:
//   node tests/page.test.js      (needs playwright)
// every song, in every key, view and verse choice, on four screens: the whole song is on the screen, nothing is cut
// off, no two words touch, and the notes are big enough to read; then the buttons, the address, printing and playing.
const { chromium } = require('playwright'), path = require('path'), url = 'file://' + path.join(__dirname, '../index.html');
const SCREENS = [['phone', 390, 844], ['phone in a browser', 375, 640], ['tablet', 820, 1180], ['laptop', 1366, 768]];
// pixels between staff lines on the smallest piano page, with one verse and with all of them:
// just under what was measured on 2026-12-24, so a change that makes the music smaller is noticed
const LEAST = { phone: [4.1, 3.7], 'phone in a browser': [3.7, 3.3], tablet: [8, 7.1], laptop: [7.7, 6.6] };
let bad = 0; const ok = (c, s) => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${s}`); };
(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const open = async (w, h, hash = '') => { const p = await browser.newPage({ viewport: { width: w, height: h } }); p.errors = []; p.on('pageerror', e => p.errors.push(e.message)); p.on('console', m => m.type() === 'error' && p.errors.push(m.text())); await p.goto(url + hash); await p.waitForSelector('body[data-ready]'); return p; };
  await Promise.all(SCREENS.map(async ([name, w, h]) => {
    const p = await open(w, h);
    const res = await p.evaluate(async () => {
      const C = window.__carols, sheet = document.getElementById('sheet'), out = [], small = { one: 99, all: 99 }; let n = 0;
      for (const song of C.songs) for (let semis = -6; semis < 6; semis++) for (const view of ['piano', 'lead', 'words']) for (const verse of [0, 1, -1]) {
        if (view === 'words' && semis % 3) continue;
        C.S.song = song.id; C.S.view = view; C.S.per[song.id] = { semis, verse, tempo: 100 }; C.setVerse(verse); n++;
        const say = s => out.push(`${song.id} ${semis} ${view} ${verse}: ${s}`), box = sheet.getBoundingClientRect();
        if (view === 'words') { for (const l of sheet.querySelectorAll('p')) { const r = l.getBoundingClientRect(); if (r.right > box.right + 1 || r.left < box.left - 1 || r.bottom > box.bottom + 1 || r.top < box.top - 1) { say(`"${l.textContent}" is cut off`); break; } } continue; }
        if (sheet.scrollHeight > sheet.clientHeight + 1) say('has to be scrolled');
        if (view === 'piano') { const k = verse < 0 ? 'all' : 'one'; small[k] = Math.min(small[k], C.shown.L.s); }
        // everything drawn is inside the page, and nothing in one system touches the next
        let last = -1e9;
        for (const g of sheet.querySelectorAll('.sys')) { const r = g.getBoundingClientRect(); if (r.top < box.top - 1 || r.bottom > box.bottom + 1 || r.left < box.left - 1 || r.right > box.right + 1) say(`a system is cut off (${[r.left - box.left, r.top - box.top, box.right - r.right, box.bottom - r.bottom].map(Math.round)})`); if (r.top < last - 1) say('two systems touch'); last = r.bottom; }
        // no two words, and no two chord names, on one line touch
        const rows = {};
        for (const t of sheet.querySelectorAll('.ly, .chord')) { const r = t.getBoundingClientRect(); (rows[Math.round(r.top) + t.className.baseVal] ||= []).push([r.left, r.right, t.textContent]); }
        for (const row of Object.values(rows)) { row.sort((a, b) => a[0] - b[0]); for (let i = 1; i < row.length; i++) if (row[i][0] < row[i - 1][1] - .3) say(`"${row[i - 1][2]}" touches "${row[i][2]}"`); }
      }
      return { out: [...new Set(out)], small, n };
    });
    ok(!res.out.length, `${name} ${w}x${h}: ${res.n} pages all fit${res.out.length ? '\n     ' + res.out.slice(0, 12).join('\n     ') + `\n     (${res.out.length})` : ''}`);
    ok(res.small.one >= LEAST[name][0] && res.small.all >= LEAST[name][1], `${name}: the smallest piano page has ${res.small.one.toFixed(1)} px between staff lines with one verse, ${res.small.all.toFixed(1)} with all`);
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
