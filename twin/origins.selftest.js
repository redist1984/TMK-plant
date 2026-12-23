'use strict';
/* Источники чисел (twin/origins.js): у каждого прибора «Схем» назван источник, паспорта приборов читаются. */
const fs = require('fs'), path = require('path');
const O = require('./origins.js'), P = require('./instr-passport.data.js');
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null && e !== '' ? ' — ' + e : '')); };
const all = JSON.parse(fs.readFileSync(path.join(__dirname, '../scheme/dept-all.json'), 'utf8')).instr;

// прибор с числом обязан иметь источник; какие ключи модель считает, проверяет рисунок «Схем» (значение не null)
const lost = all.filter((i) => i.value).map((i) => [i.tag, O.origin(i.tag, i.value, 1)]).filter((x) => !x[1].text);
ok('у каждого прибора схем есть пояснение', lost.length === 0, lost.map((x) => x[0]).join(', '));
const own = all.filter((i) => i.value && !/^(tag|level):/.test(i.value)).filter((i) => /не описан/.test(O.origin(i.tag, i.value, 1).text)
  && /величины модель не считает/.test(O.origin(i.tag, i.value, null).text));
ok('у каждой величины отделений 111 и 121 описан источник', own.length === 0, own.map((i) => i.tag).join(', '));
ok('весы: 10,24 названо расчётом, а не проектным числом', O.origin('WT-12101B', 'conv:CV-12101B', 10.24).kind === 'calc'
  && /нет/.test(O.origin('WT-12101B', 'conv:CV-12101B', 10.24).text));
ok('112–114: назван лист и поток PFD', /л\. 1, поток 4 /.test(O.origin('PT-11304', 'tag:PT-11304', 48.5).text) && /л\. 3, поток 1/.test(O.origin('FT-11307', 'tag:FT-11307', 79).text));
ok('нет числа — «нет данных» с причиной', O.origin('CT-11101', 'ct:', null).kind === 'none' && O.origin('FT-12201', 'tag:FT-12201', null).kind === 'none');
const wrong = Object.keys(P).filter((t) => !/^3147-5N1\d\d(\.1)?-0\d$/.test(P[t][0]) || !(P[t][1] > 0) || !P[t][2].length || /[\u4e00-\u9fff]/.test(JSON.stringify(P[t])));
ok('паспорта приборов: документ, лист, значение, без иероглифов', wrong.length === 0, wrong.slice(0, 8).join(', ') || Object.keys(P).length + ' приборов');
ok('паспорт весов — 70 т/ч', /70 т\/ч/.test(O.passport('WT-12101B').text));

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nИсточники чисел названы');
