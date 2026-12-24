#!/usr/bin/env node
// Puts the page together: src/, songs/, fonts/ and vendor/ into one index.html that needs no server and no network.
//   node build.mjs           write index.html
//   node build.mjs --check   exit 1 if index.html is behind its sources
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = dirname(fileURLToPath(import.meta.url)), text = f => readFileSync(join(root, f), 'utf8'), b64 = f => readFileSync(join(root, f)).toString('base64');
// the order the songs are listed in; any others follow by name
const FIRST = ['joy-to-the-world', 'silent-night', 'o-come-all-ye-faithful', 'hark-the-herald'];
const ids = readdirSync(join(root, 'songs')).filter(f => f.endsWith('.abc')).map(f => f.slice(0, -4))
  .sort((a, b) => (FIRST.indexOf(a) + 1 || 99) - (FIRST.indexOf(b) + 1 || 99) || a.localeCompare(b));
const face = (name, file, extra = '') => `@font-face{font-family:"${name}";src:url(data:font/woff2;base64,${b64('fonts/' + file)}) format("woff2");${extra}}`;
const parts = {
  css: [face('Carol Roman', 'carol-roman.woff2'), face('Carol Bold', 'carol-bold.woff2'), face('Carol Sans', 'carol-sans.woff2', 'font-weight:100 900;'),
    face('Carol Signs', 'carol-signs.woff2', 'font-weight:100 900;unicode-range:U+266D,U+266F;')].join('\n') + '\n' + text('src/style.css'),
  songs: `window.SONGS = ${JSON.stringify(ids.map(id => [id, text(`songs/${id}.abc`)])).replace(/</g, '\\u003c')};`,
  abc: text('src/abc.js'), glyphs: text('src/glyphs.js'), engrave: text('src/engrave.js'), instruments: text('vendor/instruments.js'), app: text('src/app.js'),
};
for (const [k, v] of Object.entries(parts)) if (/<\/script/i.test(v)) throw new Error(`${k} contains "</script"`);
const page = text('src/page.html').replace(/\{\{(\w+)\}\}/g, (_, k) => parts[k]), out = join(root, 'index.html');
const same = existsSync(out) && readFileSync(out, 'utf8') === page;
if (process.argv.includes('--check')) { console.log(same ? 'index.html is current' : 'index.html is behind: run node build.mjs'); process.exit(same ? 0 : 1); }
writeFileSync(out, page); console.log(`index.html: ${ids.length} songs, ${Math.round(page.length / 1024)} KB`);
