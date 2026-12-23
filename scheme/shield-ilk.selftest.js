'use strict';
// Проверка блокировок проекта на щите DCS (scheme/shield-ilk.js): срабатывают по сигналам модели,
// держатся до сброса, останавливают механизмы и ставят клапаны по логическим схемам.
const fs = require('fs');
const path = require('path');
const K = require('./shield-ilk.js');
const D = require('../twin/interlocks.data.js');
const A = require('../tools/shield-audit.js');

let bad = 0;
const ok = (n, c, e) => { console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e ? ' — ' + e : '')); if (!c) bad++; };

const ids = Object.keys(A.PROJECT_ILK);
const k = K.create(D, ids);
ok('на щит заведены все ' + ids.length + ' блокировок проекта', k.items.length === ids.length);
k.setKeys(K.keymapOf([{ tag: 'CT-11101', value: 'ct:' }]));

const sig = {};
const get = (key) => (key in sig ? sig[key] : null);
const st = (r, id) => r.list.find((x) => x.id === id);

// I-101: LIAS-11101 < 500 мм → останов PP-11101A/B, сброс PB-REST
sig['level:LT-11101'] = 1500;
let r = k.step(get);
ok('I-101: уровень 1500 мм — в норме', st(r, 'I-101').status === 'idle' && !r.stop.length);
sig['level:LT-11101'] = 400;
r = k.step(get);
ok('I-101: 400 мм — сработала, держится до сброса', st(r, 'I-101').status === 'latched');
ok('I-101: насосы PP-11101A/B остановлены', r.stop.includes('PP-11101A') && r.stop.includes('PP-11101B'));
sig['level:LT-11101'] = 1500;
r = k.step(get);
ok('I-101: уровень вернулся — без сброса держится', st(r, 'I-101').status === 'latched' && r.stop.includes('PP-11101A'));
k.reset('I-101');
r = k.step(get);
ok('I-101: сброс — в норме, насосы можно пускать', st(r, 'I-101').status === 'idle' && !r.stop.includes('PP-11101A'));
sig['level:LT-11101'] = 400;
k.step(get); k.reset('I-101');
r = k.step(get);
ok('I-101: сброс при не ушедшей причине — сработает снова', st(r, 'I-101').status === 'latched');
sig['level:LT-11101'] = 1500; k.reset('I-101');

// CSV-11101: CISA-11101 ≤ 0,3 мкСм/см → конденсат в обессоленную воду (A), иначе в оборотную (B)
sig['ct:'] = 0.2;
r = k.step(get);
ok('CSV-11101: 0,2 мкСм/см — A открыт, B закрыт', r.valves['CSV-11101A'] === 100 && r.valves['CSV-11101B'] === 0);
sig['ct:'] = 1.0;
r = k.step(get);
ok('CSV-11101: у схемы кнопка RESET — положение держится до сброса', st(r, 'CSV-11101').status === 'latched' && r.valves['CSV-11101A'] === 100);
k.reset('CSV-11101');
r = k.step(get);
ok('CSV-11101: после сброса при 1,0 мкСм/см — A закрыт, B открыт', r.valves['CSV-11101A'] === 0 && r.valves['CSV-11101B'] === 100);
ok('сигнал CISA-11101 найден по прибору схемы CT-11101 (ключ «ct:»)', st(r, 'CSV-11101').causes[0].v[0] === 1.0);

// I-13101, I-13301, I-13401: уровень бассейна из twin/basins.js — на нормальном уровне подпитка закрыта, ниже 500 мм открыта
for (const code of ['131', '133', '134']) {
  const b = require('../twin/basins.js').create(code), id = 'I-' + code + '01', lsv = 'LSV-' + code + '01';
  const kb = K.create(D, ids), gb = (key) => b.get(key);
  let rb = kb.step(gb);
  const calm = !st(rb, id).fired && rb.valves[lsv] !== 100;
  let t = 0;
  // такт щита 250 мс при ускорении ×60 — 15 с модельного времени
  while (rb.valves[lsv] !== 100 && t++ < 9000) { b.step(15); rb = kb.step(gb); }
  b.step(60); b.step(15);                             // прибор округляет до 1 мм, модель открывает чуть позже
  ok(id + ': норма — подпитка не открыта, ниже 500 мм — открыта, как и клапан модели', calm && rb.valves[lsv] === 100 && b.get('tag:' + lsv) === 100,
    'через ' + (t / 240).toFixed(1) + ' ч');
}

// B-TRIP: реле давления оборотной воды — ниже 0,25 МПа останавливает воздуходувку (регламент, п. 4.2.10)
{
  const b = require('../twin/basins.js').create('133'), kb = K.create(D, ids), gb = (key) => b.get(key);
  let rb = kb.step(gb, () => true);
  const calm = !rb.stop.includes('BO-11301');
  b.setRunning('PP-13301A', false); b.setRunning('PP-13301B', false);
  rb = kb.step(gb, () => true);
  ok('B-TRIP: насосы 133 стоят — воздуходувка остановлена', calm && rb.stop.includes('BO-11301'));
}

// H-LEVEL: 2 из 3 LIAS-11401A/B/C > 150 мм → открыть HV-11401
sig['level:LT-11401A'] = 200; sig['level:LT-11401B'] = 100; sig['level:LT-11401C'] = 100;
r = k.step(get);
ok('H-LEVEL: 1 из 3 выше 150 мм — не срабатывает', !st(r, 'H-LEVEL').fired && r.valves['HV-11401'] === undefined);
sig['level:LT-11401B'] = 180;
r = k.step(get);
ok('H-LEVEL: 2 из 3 — аварийный слив HV-11401 открыт на 100 %', st(r, 'H-LEVEL').fired && r.valves['HV-11401'] === 100);

// пуск/останов механизмов и давления пара
{
  const s = { 'tag:PT-11405': 6.6, 'tag:PT-11407': 6.4, 'level:LT-11401A': 0, 'level:LT-11401B': 0, 'level:LT-11401C': 0,
    'tag:HG-11501': 3000, 'tag:PT-11503': 0.8, 'p:cond': 0.008, 't:cond': 42 };
  const off = new Set(), k3 = K.create(D, ids);
  const step = () => k3.step((q) => (q in s ? s[q] : null), (t) => !off.has(t));
  const S = (id) => st(r, id).status;
  r = step();
  const live = ['F-1', 'B-PROC', 'B-TRIP', 'B-OIL', 'H-LEVEL', 'H-P1405', 'H-P1407', 'T-01', 'T-02', 'T-03', 'T-06', 'T-07', 'T-10', 'T-11', 'T-12', 'T-13', 'T-17'];
  ok('работающий завод: ' + live.join(', ') + ' — в норме', live.every((id) => S(id) === 'idle'), live.map(S).join(' '));
  ok('работающий завод: ничего не остановлено', !r.stop.length);
  off.add('PP-114.101A'); r = step();
  ok('остановлен один питательный насос — F-1 и B-PROC молчат', S('F-1') === 'idle' && S('B-PROC') === 'idle');
  off.add('PP-114.101B'); r = step();
  ok('остановлены оба — стоп воздуходувки и насосов серы', r.stop.includes('BO-11301') && r.stop.includes('PP-12201A') && r.stop.includes('PP-12201B'));
  ok('F-1 закрывает AV-11301, AV-11302, HV-11201', ['AV-11301', 'AV-11302', 'HV-11201'].every((t) => r.valves[t] === 0));
  off.clear(); k3.reset('F-1'); k3.reset('B-PROC');
  s['tag:PT-11405'] = 7.3; r = step();
  ok('H-P1405: 7,3 МПа при уставке DCS 7,2 — продувка HV-11402', S('H-P1405') === 'latched' && r.valves['HV-11402'] === 100);
  s['p:cond'] = 0.03; r = step();
  ok('T-11: −71 кПа — сигнал, турбина не останавливается', st(r, 'T-11').fired && !r.stop.includes('ST-11501'));
  s['p:cond'] = 0.05; r = step();
  ok('T-11: −51 кПа — останов турбины', r.stop.includes('ST-11501'));
  s['p:cond'] = 0.008; s['tag:PT-11503'] = 0.5; r = step();
  ok('T-10: отбор 0,5 МПа — сигнал без останова', S('T-10') === 'active' && !r.stop.includes('ST-11501'));
  s['tag:PT-11503'] = 0.8; s['tag:HG-11501'] = 3310; r = step();
  ok('T-07: 3310 об/мин — ниже уставки прибора, молчит', !r.stop.includes('ST-11501'));
  s['tag:HG-11501'] = 3395; r = step();
  ok('T-07: 3395 об/мин — останов турбины', r.stop.includes('ST-11501'));

  s['tag:HG-11501'] = 3000; k3.reset('T-07'); k3.reset('T-11'); r = step();
  ok('турбина снова в норме', !r.stop.includes('ST-11501'));
  s['tag:TIE4201'] = 90; r = step();
  ok('T-04: ручной ввод 90 °C — только сигнал', S('T-04') === 'active' && !r.stop.includes('ST-11501'));
  s['tag:TIE4201'] = 101; r = step();
  ok('T-04: 101 °C — останов турбины', r.stop.includes('ST-11501'));
  s['tag:PS3211'] = 0.8; r = step();   // прибор DCS — МПа, лист блокировки — кПа
  ok('ручной ввод главнее паспортной нормы: PS3211 0,8 МПа = 800 кПа — T-01', S('T-01') === 'active');

  // LSV-13301: ≤ 500 мм открывает, ≥ 2900 мм закрывает, между уставками стоит как был
  const lv = (mm) => { s['level:LT-13301'] = mm; k3.reset('I-13301'); return step().valves['LSV-13301']; };
  ok('I-13301: до первой уставки положение клапана неизвестно', lv(1500) === undefined);
  ok('I-13301: 450 мм — открыт, 1500 — остаётся, 2950 — закрыт, 1500 — остаётся',
    [lv(450), lv(1500), lv(2950), lv(1500)].join() === '100,100,0,0');
}

// нет сигнала в модели — «нет данных», ничего не делает
const k2 = K.create(D, ids);
r = k2.step(() => null);
ok('без сигналов модели — все «нет данных»', r.list.every((x) => x.status === 'unknown'));
ok('без сигналов модели — ни остановов, ни клапанов', !r.stop.length && !Object.keys(r.valves).length);

ok('ключи: LIAS-114.151B → level:LT-114.151B', K.keysFor('LIAS-114.151B').includes('level:LT-114.151B'));
const src = fs.readFileSync(path.join(__dirname, 'shield-ilk.js'), 'utf8');
ok('без Date.now и Math.random', !/Date\.now|Math\.random/.test(src));

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nБлокировки проекта на щите: срабатывают по модели');
