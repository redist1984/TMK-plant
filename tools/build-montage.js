#!/usr/bin/env node
/*
 * Собирает montage-data.js — запасные данные отчёта о монтаже (без интернета, APK, офлайн-файл). Свежие данные
 * приложение читает из таблицы само (montage.js, docs/montazh.md); разбор листов общий — montage-parse.js.
 *
 * Запуск:  node tools/build-montage.js [<ссылка или номер таблицы>] [--no-notes]
 *   без ссылки — таблица из montage-source.js;
 *   --no-notes — без примечаний к оборудованию (открытый репозиторий tmk-plant).
 */
'use strict';
const fs = require('fs'), path = require('path'), { execFile } = require('child_process');
const P = require('../montage-parse.js'), SRC = require('../montage-source.js');

const args = process.argv.slice(2).filter((a) => a !== '--no-notes');
const id = P.idOf(args[0] || SRC.id);
if (!id) { console.error('нужна ссылка на таблицу: node tools/build-montage.js <ссылка>'); process.exit(1); }
// curl, а не fetch: берёт настройки прокси из окружения
const get = (url) => new Promise((ok, no) => execFile('curl', ['-sfL', '--compressed', '-m', '120', url], { maxBuffer: 1 << 26 },
  (e, out) => (e ? no(new Error('не читается лист таблицы, код curl ' + e.code)) : ok(out))));

(async () => {
  const now = new Date(), p = (n) => String(n).padStart(2, '0');
  const D = await P.read(id, get, `${p(now.getDate())}.${p(now.getMonth() + 1)}.${now.getFullYear()}`, !process.argv.includes('--no-notes'));
  D.ts = now.getTime();
  const body = (v) => (Array.isArray(v) && typeof v[0] !== 'string' ? '[\n' + v.map((x) => JSON.stringify(x)).join(',\n') + ']' : JSON.stringify(v));
  const out = path.join(__dirname, '..', 'montage-data.js');
  fs.writeFileSync(out, '// Сгенерировано tools/build-montage.js из таблицы «Статус монтажа и график». Руками не править.\n'
    + '// eq: отделение, позиция, название, количество, %, статус, примечание; pipe: отделение, группа, линия, среда, Ø, длина, статус, дата, %;\n'
    + '// cab: отделение, сеть (e — электрика, k — КИП), № кабеля, откуда, куда, марка, сечение, длина, статус, дата, %, прибор; work: отделение, вид, работа, ед., объём, %\n'
    + "(function(D){if(typeof module!=='undefined'&&module.exports)module.exports=D;else self.MONTAGE_DATA=D})({\n"
    + Object.entries(D).map(([k, v]) => k + ':' + body(v)).join(',\n') + '});\n');
  console.log(`оборудование ${D.eq.length}, линии ${D.pipe.length}, кабели ${D.cab.length}, работы ${D.work.length}, ${Math.round(fs.statSync(out).size / 1024)} КБ`);
})().catch((e) => { console.error(e.message); process.exit(1); });
