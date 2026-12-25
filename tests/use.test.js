// Uses the built page the way a person would, in headless Chromium, and checks what happens:
//   node tests/use.test.js      (needs playwright)
// fingers and keys, playing, printing, and what is kept between visits. tests/page.test.js checks how the pages look.
const { chromium } = require('playwright'), path = require('path'), url = 'file://' + path.join(__dirname, '../index.html');
let bad = 0; const ok = (c, s) => { if (!c) bad++; console.log(`${c ? 'ok  ' : 'FAIL'} ${s}`); };
const PHONE = { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true }, TABLET = { viewport: { width: 820, height: 1106 }, hasTouch: true, isMobile: true }, LAPTOP = { viewport: { width: 1440, height: 789 } };
(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  // saved: what an earlier visit left behind
  const open = async (dev, hash = '', { saved, slow, ...more } = {}) => {
    const c = await browser.newContext({ ...dev, ...more }), p = await c.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
    if (saved !== undefined) await p.addInitScript(s => { if (!sessionStorage.been) { sessionStorage.been = 1; localStorage.setItem('carols', s); } }, typeof saved === 'string' ? saved : JSON.stringify(saved));
    if (slow) await (await c.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: slow });
    await p.goto(url + hash); await p.waitForSelector('body[data-ready]', { timeout: 20000, state: 'attached' }).catch(() => {}); return p;
  };
  const title = p => p.title(), playing = p => p.waitForFunction(() => window.__carols.run, null, { timeout: 45000 }).then(() => true, () => false);
  const touch = async (p, frames) => { const c = await p.context().newCDPSession(p); for (const [type, ...pts] of frames) { await c.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) }); await p.waitForTimeout(16); } await p.waitForTimeout(250); };
  const drag = (x0, x1, y) => [['touchStart', [x0, y, 1]], ...[...Array(8)].map((_, i) => ['touchMove', [x0 + (x1 - x0) * (i + 1) / 8, y, 1]]), ['touchEnd']];
  const T = {
    async fingers() {
      const p = await open(PHONE, '#hark-the-herald-F-piano-1');
      await touch(p, [['touchStart', [170, 300, 1]], ['touchStart', [170, 300, 1], [220, 300, 2]], ...[...Array(10)].map((_, i) => ['touchMove', [170 - 12 * i, 300, 1], [220 + 12 * i, 300, 2]]), ['touchEnd', [62, 300, 1]], ['touchEnd']]);
      const z = await p.evaluate(() => visualViewport.scale); ok(z > 1.5 && /^Hark/.test(await title(p)), `spreading two fingers makes the music bigger (${z.toFixed(1)} times) and keeps the song: ${await title(p)}`);
      await touch(p, drag(300, 100, 300)); ok(/^Hark/.test(await title(p)), 'dragging one finger over the enlarged music keeps the song');
      const left = await p.evaluate(() => visualViewport.offsetLeft); await touch(p, drag(100, 340, 300)); const l2 = await p.evaluate(() => visualViewport.offsetLeft); ok(left !== l2, `and moves across it (${left.toFixed(0)} to ${l2.toFixed(0)})`);
      const q = await open(PHONE, '#hark-the-herald-F-piano-1'); await touch(q, drag(300, 100, 300)); ok(/^Joy/.test(await title(q)), `a swipe at the usual size changes the song: ${await title(q)}`);
      await q.touchscreen.tap(200, 300); await q.waitForTimeout(500); ok(await q.evaluate(() => document.body.classList.contains('bare')), 'a tap hides the buttons');
    },
    async lines() {                               // a stray tap in the middle of a song shouldn't move the bars about for nothing
      for (const dev of [PHONE, { ...PHONE, viewport: { width: 390, height: 844 } }, TABLET]) {
        const p = await open(dev), r = await p.evaluate(async () => {
          const C = __carols, out = [], rest = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 30))), cuts = () => C.shown.L.systems.map(s => s.j).join(); let least = 9, n = 0, moved = 0;
          for (const s of C.songs) for (const view of ['piano', 'lead']) for (const semis of [0, 3]) for (const verse of [0, -1]) { C.setSong(s.id); C.setView(view); C.setKey(semis); C.setVerse(verse); await rest(); const a = cuts(), s0 = C.shown.L.s; document.body.classList.add('bare'); await rest(); const b = cuts(), s1 = C.shown.L.s; least = Math.min(least, s1 / s0); document.body.classList.remove('bare'); await rest(); n++; if (a !== b) moved++; if (a !== b && s1 / s0 < 1.07 || a !== cuts()) out.push(`${s.id} ${view} ${semis} ${verse}: ${a} to ${b}, back to ${cuts()}`); }
          return { out, least, n, moved }; });
        ok(!r.out.length && r.least > .999, `${dev.viewport.width}x${dev.viewport.height}: hiding the buttons moves the bars on ${r.moved} of ${r.n} pages, only where the notes grow by 7% or more, and showing them puts every bar back; no notes get smaller (${r.least.toFixed(2)}) ${r.out.slice(0, 4).join('; ')} ${r.out.length || ''}`); await p.context().close();
      }
    },
    async play() {
      const p = await open(PHONE, '#hark-the-herald-F-piano-1', { slow: 6 });
      await p.click('#play'); await p.waitForTimeout(150); ok(await p.evaluate(() => getComputedStyle(document.querySelector('#play .stop')).display !== 'none'), 'while the piano gets ready, Play has turned into Stop');
      await p.click('#up'); ok(await p.evaluate(() => !window.__carols.run && getComputedStyle(document.querySelector('#play .go')).display !== 'none'), 'changing the key calls that off');
      await p.click('#play'); ok(await playing(p), 'and the next tap on Play plays');
      await p.click('#play'); ok(await p.evaluate(() => !window.__carols.run), 'and the one after that stops');
    },
    async address() {
      const p = await open(LAPTOP, '#silent-night-Bb-piano-1'); await p.click('#play'); await playing(p);
      await p.evaluate(() => { location.hash = '#joy-to-the-world-F-piano-1'; }); await p.waitForTimeout(200); ok(await p.evaluate(() => !window.__carols.run), 'a new address stops the song that was playing');
      await p.evaluate(() => { location.hash = '#hark-the-herald-F#-lead-1'; }); await p.waitForTimeout(200); ok(/ in G♭$/.test(await title(p)), `F# in an address is G♭: ${await title(p)}`);
    },
    async parts() {
      const p = await open(TABLET, '#joy-to-the-world-D-lead-1'), heard = () => p.evaluate(() => { const l = __carols.run.ev.filter(e => e.played); return [l.length, l.filter(e => !e.tune && !e.hand).length, l.filter(e => e.hand).length]; });
      await p.click('#play'); await playing(p); await p.waitForTimeout(1500); const a = await heard(); await p.click('[data-view=piano]'); await p.waitForTimeout(1500); const b = await heard(); await p.click('[data-view=lead]'); await p.waitForTimeout(700); const c = await heard(); await p.waitForTimeout(1500); const d = await heard();
      ok(a[0] > 1 && !a[1] && !a[2], `the tune view plays the tune alone (${a})`); ok(b[1] > 3, `going to the piano view while it plays brings in the other parts (${b})`); ok(d[0] > c[0] && d[1] === c[1], `and going back leaves the tune again (${c} to ${d})`);
      await p.click('#play'); await p.click('[data-view=easy]'); await p.click('#play'); await playing(p); await p.waitForTimeout(2500); const e = await heard(), n = await p.evaluate(() => [...document.querySelectorAll('.n.on')].map(e => e.dataset.v).sort().join(''));
      ok(!e[1] && e[2] >= 6 && e[2] % 3 === 0 && e[0] > e[2], `the easy view plays the tune and three-note chords, and nothing else (${e})`); ok(n === 'LLLS', `and lights them (${n})`);
    },
    async lengths() {                             // every written note is played, once, for as long as it is written
      const p = await open(LAPTOP); const wrong = await p.evaluate(async () => {
        const C = __carols, out = [];
        for (const s of C.songs) {
          C.setSong(s.id); C.setView('piano'); C.start(); while (!C.run) await new Promise(r => setTimeout(r, 30)); const ev = C.run.ev.filter(e => !e.hand); C.stop();
          for (const v of 'SATB') { const l = s.voices[v]; l.forEach((n, i) => { if (n.rest || n.tied) return; let d = n.dur; for (let k = i + 1; l[k]?.tied; k++) d += l[k].dur; const e = ev.find(e => e.t === n.t && e.midi === n.midi); if (!e || e.dur < d) out.push(`${s.id} ${v} at ${n.t}: ${e ? e.dur : 'nothing'} for ${d}`); }); }
        } return out; });
      ok(!wrong.length, `every note is played for its written length ${wrong}`);
    },
    async keys() {
      const p = await open(LAPTOP, '#joy-to-the-world-D-piano-1'); await p.click('#up'); const t = await title(p); await p.keyboard.press(' ');
      ok(await playing(p) && await title(p) === t, `after a click on +, Space plays and the key stays: ${t}, ${await title(p)}`); await p.keyboard.press(' '); ok(await p.evaluate(() => !window.__carols.run), 'and Space again stops');
      await p.click('#song'); await p.click('#list button:has-text("Silent")'); await p.keyboard.press(' '); ok(await playing(p) && !await p.evaluate(() => document.getElementById('book').open), 'after picking a song, Space plays it'); await p.keyboard.press(' ');
      await p.focus('#up'); const k = await title(p); await p.keyboard.press(' '); ok(await title(p) !== k, 'someone who tabs to + can still press it with Space');
      await p.focus('#verse [data-v="1"]'); await p.keyboard.press('Enter'); ok(await p.evaluate(() => document.activeElement.dataset.v) === '1', 'and stays on a verse button after pressing it');
    },
    async picker() {
      const p = await open(PHONE); await p.click('#keyname'); ok(/D4.*D5/.test(await p.textContent('#pick')), 'the key picker says how high and low the tune goes'); await p.click('#keys button:text-is("C")'); ok(await p.isVisible('#keys'), 'it stays open to try another key');
      await p.click('#picked'); ok(!await p.isVisible('#keys'), 'Done closes it'); await p.click('#keyname'); await p.click('#play'); ok(!await p.isVisible('#keys'), 'and so does Play');
      await p.click('#song'); ok(/100%/.test(await p.textContent('.opts')), 'the tempo has a number');
      const t = await open(TABLET); const seen = await t.evaluate(() => [...document.querySelectorAll('.top, .bar')].map(e => e.innerText).join(' ')); ok(/D4 to D5/.test(seen), 'a tablet shows how high and low the tune goes');
      const small = await t.evaluate(() => [...document.querySelectorAll('#keys button')].map(b => b.getBoundingClientRect()).reduce((a, r) => [Math.min(a[0], r.width), Math.min(a[1], r.height)], [99, 99])); ok(small[0] >= 40 && small[1] >= 34, `and its smallest key is ${small.map(Math.round).join(' by ')}`);
      const n = await open({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true }); const off = await n.evaluate(() => { __carols.setVerse(-1); return Math.max(...[...document.querySelectorAll('button')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect().right)); }); ok(off <= 320, `on a 320 px phone the buttons end at ${off.toFixed(0)}`);
    },
    async saved() {
      for (const saved of ['{"per":null}', '{"per":{"joy-to-the-world":null}}', '{"per":{"joy-to-the-world":{}}}', '{"song":"constructor"}', '{"per":{"joy-to-the-world":{"semis":"x","verse":99,"tempo":-4}}}', '[1', 'null']) { const p = await open(PHONE, '', { saved }); ok(await p.evaluate(() => document.querySelectorAll('#sheet .n').length > 50) && !p.errors.length, `opens after an earlier visit left ${saved} ${p.errors}`); await p.context().close(); }
      const p = await open(PHONE, '', { colorScheme: 'light' }), dark = () => p.evaluate(() => document.documentElement.classList.contains('night'));
      await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForTimeout(100); ok(await dark(), 'the page turns dark when the phone does'); await p.reload(); await p.waitForSelector('body[data-ready]', { state: 'attached' }); ok(await dark(), 'on the next visit too');
      await p.click('#song'); await p.click('#night'); await p.reload(); await p.waitForSelector('body[data-ready]', { state: 'attached' }); ok(!await dark(), 'unless the person has chosen'); 
      await p.evaluate(() => { __carols.setSong('hark-the-herald'); __carols.setKey(-3); }); ok(await p.evaluate(() => JSON.parse(localStorage.getItem('carols')).per['hark-the-herald'].key) === 'D', "a song's key is kept by its name");
    },
    async printing() {
      const pages = b => (b.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
      for (const [song, verse] of [['hark-the-herald', 1], ['joy-to-the-world', 'all'], ['o-come-all-ye-faithful', 'all']]) {
        const p = await open(PHONE, `#${song}-F-words-${verse}`); await p.evaluate(() => dispatchEvent(new Event('beforeprint'))); await p.emulateMedia({ media: 'print' });
        const r = await p.evaluate(() => ({ music: document.querySelectorAll('#print .score').length, words: document.querySelector('#print .words')?.innerText || '', size: parseFloat(getComputedStyle(document.querySelector('#print .words') || document.body).fontSize) }));
        ok(!r.music && /\w/.test(r.words) && r.size > 11, `from Words, Print prints the words of ${song}, at ${r.size} px`); for (const format of ['Letter', 'A4']) ok(pages(await p.pdf({ format })) === 1, `on one ${format} page`); await p.context().close();
      }
      const p = await open(PHONE, '', { colorScheme: 'dark' }); await p.emulateMedia({ media: 'print', colorScheme: 'dark' }); ok(await p.evaluate(() => getComputedStyle(document.documentElement).colorScheme) === 'light', 'the dark page prints on white paper');
    },
  };
  const only = process.argv[2]; await Promise.all(Object.entries(T).filter(([n]) => !only || n === only).map(async ([n, f]) => { try { await f(); } catch (e) { ok(false, `${n} stopped: ${e.message.split('\n')[0]}`); } }));
  await browser.close(); console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
})();
