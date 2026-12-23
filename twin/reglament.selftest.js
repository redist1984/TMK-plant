'use strict';
/*
 * Сверка модели с нормами технологического режима (регламент, табл. 8.1).
 *   node twin/reglament.selftest.js
 * Строка ok:true — модель в проектной точке обязана попасть в норму.
 * Строка ok:false — расхождение объяснено (why); если модель вдруг попала в норму,
 * пометку нужно снять, иначе объяснение устарело.
 */
const fs = require('fs');
const path = require('path');
global.window = global; global.self = global;
const ROOT = path.join(__dirname, '..');

// модули отделения 111 подключаются к scheme/sim.js через self.<Имя>, как в браузере
for (const f of ['heatcap', 'converter', 'model', 'tank', 'vessels', 'melt', 'thermal', 'physics', 'pid', 'limits', 'tracing', 'journal', 'motors', 'process']) {
  const p = path.join(ROOT, 'twin', f + '.js');
  const m = /else (?:self|root)\.(\w+) =/.exec(fs.readFileSync(p, 'utf8'));
  const mod = require(p);
  if (m) global[m[1]] = mod;
}
require(path.join(ROOT, 'pfd', 'pfd-data.js'));
const Sim = require(path.join(ROOT, 'scheme', 'sim.js'));
const Combustion = require('./combustion.js');
const Storage = require('./storage.js');
const R = require('./reglament.js');

const sim = Sim.create();
for (let i = 0; i < 600; i++) sim.step(1);
const line = Combustion.create();
line.step(3600);
const store = Storage.create();

let fail = 0;
const rows = R.check({ sim, line, store });
const fmt = (x) => (x == null ? '—' : Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(3));
for (const r of rows) {
  const norm = r.lo === r.hi ? String(r.lo) : r.lo + '…' + r.hi;
  let bad = '';
  if (r.v == null) bad = 'модель не даёт значения';
  else if (r.ok && !r.in) bad = 'вне нормы регламента';
  else if (!r.ok && r.in) bad = 'попало в норму — снять пометку «расхождение» и объяснение';
  if (!r.ok && !r.why) bad = 'расхождение без объяснения';
  const mark = bad ? 'FAIL' : (r.ok ? 'OK  ' : 'РАСХ');
  console.log(mark + ' ' + r.dept + ' ' + r.tag.padEnd(10) + ' ' + r.what.slice(0, 48).padEnd(48) + ' модель ' + fmt(r.v).padStart(8) + '  норма ' + norm + ' ' + r.unit + (bad ? '  ← ' + bad : ''));
  if (bad) fail++;
}
// режимы спаренного оборудования (R.MODES): модель должна работать так же
const mode = (name, cond, info) => { console.log((cond ? 'OK   ' : 'FAIL ') + 'режим: ' + name + (info ? ' — ' + info : '')); if (!cond) fail++; };
for (const b of ['PP-11101', 'PP-11102', 'PP-11103', 'PP-11104', 'PP-11105', 'PP-11106', 'PP-11108', 'PP-11109']) {
  mode(b + 'A/B — рабочий A, резерв B', sim.isRunning(b + 'A') && !sim.isRunning(b + 'B'));
}
mode('TK-11101A/B — обе ванны в работе (мешалки)', sim.isRunning('AG-11101A') && sim.isRunning('AG-11101B'));
mode('CV-12101A/B — оба конвейера', sim.isRunning('CV-12101A') && sim.isRunning('CV-12101B'));
mode('FR-11101A/B — фильтрует один', ['FR-11101A', 'FR-11101B'].indexOf(sim.get('filter:duty')) >= 0, sim.get('filter:duty'));
mode('SM-11201A/B/C — три рабочих дают проектную серу', Math.abs(line.sulfur() - 20.48) < 0.01, line.sulfur().toFixed(2) + ' т/ч');
// нормы для карточек приборов схемы (normFor): перевод единиц и пометка check
const nf = (name, cond, info) => { console.log((cond ? 'OK   ' : 'FAIL ') + 'норма на схеме: ' + name + (info ? ' — ' + info : '')); if (!cond) fail++; };
const n1 = R.normFor('TE-11205A/B', '°C');
nf('TE-11205A/B → строка TE-11205A, 1000…1150 °C, подсвечивается', n1 && n1.lo === 1000 && n1.hi === 1150 && n1.check);
const n2 = R.normFor('PT-11204', 'кПа');
nf('PT-11204: 0,042 МПа → 42 кПа, норма одним числом не подсвечивается', n2 && Math.abs(n2.lo - 42) < 1e-9 && !n2.check);
const n3 = R.normFor('FT-11202', 'м³/ч');
nf('FT-11202: объяснённое расхождение (ok:false) не подсвечивается', n3 && !n3.check);
nf('LT-12201A в мм: нормы в % нет перевода — шкалы нет', R.normFor('LT-12201A', 'мм') === null);
nf('прибор без нормы — null', R.normFor('TE-11231', '°C') === null);
// карточки схемы считаются одинаково в отрисовке и в раскладке
const RS = require('../scheme/render.js');
const c1 = RS.cardSize([{ tag: 'TE-11207', unit: '°C' }, { tag: 'PT-11204', unit: 'кПа' }], R.normFor);
nf('карточка T + P со шкалами: две строки по 27 px', c1.h === 2 + 27 + 27, c1.w + '×' + c1.h);
const ok = rows.filter((r) => r.ok).length;
console.log('\nстрок ' + rows.length + ': в норме ' + ok + ', известных расхождений ' + (rows.length - ok));
if (fail) { console.error('сверка с регламентом: ошибок ' + fail); process.exit(1); }
console.log('Модель сверена с нормами регламента (табл. 8.1).');
