// Сборка закрытого сайта: в dist/ всё, что отдавал GitHub Pages, кроме служебных папок (docs/cloudflare.md).
// node cloudflare/build.js
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'dist');
const SKIP = new Set(['android', 'cloudflare', 'dist', 'dist-offline', 'node_modules', 'tools',
  'package.json', 'package-lock.json', 'wrangler.jsonc']);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const name of fs.readdirSync(ROOT)) {
  if (name.startsWith('.') || SKIP.has(name)) continue;
  fs.cpSync(path.join(ROOT, name), path.join(OUT, name), { recursive: true });
}
// Без этого браузер запрашивает manifest.json без cookie входа и не предлагает установить приложение
const index = path.join(OUT, 'index.html'), html = fs.readFileSync(index, 'utf8');
const LINK = '<link rel="manifest" href="manifest.json">';
if (!html.includes(LINK)) throw new Error('index.html: не найдена ссылка на manifest.json');
fs.writeFileSync(index, html.replace(LINK, '<link rel="manifest" href="manifest.json" crossorigin="use-credentials">'));

// Пределы статических файлов Cloudflare на бесплатном плане: 25 МиБ на файл, 20 000 файлов
let files = 0, bytes = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    const size = fs.statSync(p).size;
    if (size > 25 * 1024 * 1024) throw new Error(`${path.relative(OUT, p)}: больше 25 МиБ`);
    files++; bytes += size;
  }
})(OUT);
if (files > 20000) throw new Error(`файлов ${files}, больше 20 000`);
console.log(`dist: файлов ${files}, ${(bytes / 1048576).toFixed(0)} МиБ`);
