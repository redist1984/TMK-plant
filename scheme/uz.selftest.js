#!/usr/bin/env node
/* Узбекский словарь «Схем»: каждая русская надпись на схемах отделений переводится. */
'use strict';
const fs = require('fs'), path = require('path');
const { tr, DICT } = require('./uz.js');
let bad = 0;
const fail = (m) => { bad++; console.log('✖ ' + m); };
const RU = /[а-яё]/i;
const SKIP = new Set(['from', 'to', 'by', 'ref', 'src', 'source', 'comment']);
let n = 0;
for (const f of fs.readdirSync(__dirname).filter((x) => /^dept-.*\.json$/.test(x))) {
  const seen = new Set();
  (function walk(o) {
    if (typeof o === 'string') {
      if (!RU.test(o) || seen.has(o)) return;
      seen.add(o); n++;
      const t = tr(o);
      if (RU.test(t)) fail(f + ': нет перевода «' + o + '» → «' + t + '»');
    } else if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') for (const k in o) if (!SKIP.has(k)) walk(o[k]);
  })(JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')));
}
for (const k in DICT) {
  if (RU.test(DICT[k])) fail('кириллица в переводе «' + k + '»');
  // числа источника сохраняются в переводе
  const num = (s) => (s.match(/\d+(?:[.,]\d+)?/g) || []).sort().join(' ');
  if (num(k) !== num(DICT[k])) fail('числа разошлись: «' + k + '» → «' + DICT[k] + '»');
}
// шаги пуска и останова (twin/startup.js)
for (const p of require('../twin/startup.js').PLANS) for (const t of [p.title].concat(p.steps.map((x) => x.title), p.steps.map((x) => x.src))) if (RU.test(tr(t))) fail('пуск: нет перевода «' + t + '» → «' + tr(t) + '»');
// отказы оборудования (twin/faults.js): названия, виды и показания ленты событий
for (const f of require('../twin/faults.js').FAULTS) for (const t of [f.title, f.group].concat(f.watch.map((w) => w[0]))) if (RU.test(tr(t))) fail('отказы: нет перевода «' + t + '»');
const eq = (a, b) => { if (tr(a) !== b) fail('«' + a + '» → «' + tr(a) + '», ждали «' + b + '»'); };
eq('20,4 т/ч', '20,4 t/soat');
eq('EX-11201 · котёл-утилизатор', 'EX-11201 · utilizator-qozon');
eq('тега PP-1 в таблице нет', 'jadvalda PP-1 tegi yo‘q');
eq('PP-11101A', 'PP-11101A');
if (bad) { console.log('✖ ошибок: ' + bad); process.exit(1); }
console.log('✔ узбекский словарь «Схем»: надписей ' + n + ', записей ' + Object.keys(DICT).length);
