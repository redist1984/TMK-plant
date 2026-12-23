'use strict';
/*
 * Уставки и блокировки отделения 111: уставки — как в таблице DCS, блокировки — как в логических схемах проекта.
 */
const L = require('./limits.js');
const DCS = require('./dcs-signals.data.js').signals, ILK = require('./interlocks.data.js').items;

let failed = 0;
const ok = (n, c, e) => { if (!c) failed++; console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : '')); };

// 1. каждая уставка — строка таблицы DCS
const row = (t) => DCS[t] || DCS[t.replace(/[AB]$/, 'A/B')];
const bad = Object.keys(L.LIMITS).filter((t) => { const r = row(t); return !r || ['LL', 'L', 'H', 'HH'].some((k, i) => (r[k] == null ? null : r[k]) !== L.LIMITS[t][i]); });
ok('уставки совпадают с таблицей DCS', bad.length === 0, bad.join(', ') || Object.keys(L.LIMITS).length + ' приборов');

// 2. каждая блокировка — логическая схема проекта: причина, уставка, насосы
const wrong = Object.keys(L.STOPS).filter((t) => {
  const [id, pumps] = L.STOPS[t], x = ILK.find((i) => i.id === id);
  const c = x && x.causes.find((q) => q.tag.slice(-5) === t.slice(-5) && /^LI/.test(q.tag));
  return !c || c.cond.value !== L.LIMITS[t][0] || x.effects.map((e) => e.tag).join() !== pumps.join();
});
ok('блокировки совпадают с логическими схемами 111', wrong.length === 0, wrong.join(', ') || 'I-101, I-111, I-103, I-104, I-105');

// 3. работа
ok('145 °C — норма, 150 — высокая', L.level('TE-11101A', 145) === null && L.level('TE-11101A', 150) === 'H');
ok('уровень 1500 — норма, 2200 — высокий, 500 — очень низкий', L.level('LT-11101', 1500) === null && L.level('LT-11101', 2200) === 'H' && L.level('LT-11101', 500) === 'LL');
ok('тега нет в таблице — тревоги нет', L.level('PT-11104', 0.1) === null && L.level('XX-99999', 1) === null);
const dry = L.interlock(L.check({ 'LT-11103': 450, 'LT-11101': 1500, 'LT-11106': 800 }));
ok('сухой ход останавливает только свои насосы', dry.length === 1 && dry[0].pumps.join() === 'PP-11102A,PP-11102B', JSON.stringify(dry));
ok('перелив и перегрев ничего не останавливают: таких блокировок в проекте нет', L.interlock(L.check({ 'LT-11101': 2400, 'TE-11101A': 170 })).length === 0);

if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Уставки и блокировки 111 — по проекту.');
