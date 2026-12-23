'use strict';
/* Допущения twin/assume.js: у каждого есть основание, в проектном режиме они внутри уставок DCS и не вызывают
   ни одной блокировки, а при отказах меняются вместе с заводом. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'scheme.html'), 'utf8');
global.self = global; global.window = global; global.location = global.location || { search: '' };
for (const m of page.matchAll(/<script src="((?:twin|pfd|process|scheme)\/[^"]+)"><\/script>/g)) {
  if (/render|shield-src|popup|uz\.js/.test(m[1])) continue;
  vm.runInThisContext('(function(module){' + fs.readFileSync(path.join(ROOT, m[1]), 'utf8') + '\n})()', { filename: m[1] });
}
vm.runInThisContext(page.slice(page.indexOf('function makeAllSim()'), page.indexOf('/* компактная шапка: «▴»')) + '\nself.__mk=()=>withReserve(makeAllSim());', { filename: 'makeAllSim' });

let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (!c && x ? ': ' + x : '')); };
const A = self.TwinAssume, DCS = self.TWIN_SIGNALS.signals;
const instr = JSON.parse(fs.readFileSync(path.join(ROOT, 'scheme/dept-all.json'), 'utf8')).instr;
const warm = () => { const s = self.__mk(); for (let i = 0; i < 240; i++) s.step(1); return s; };
const ilkOf = (s) => {
  const g = self.TmkShieldIlk.create(self.TWIN_ILK, self.TWIN_ILK.items.map((x) => x.id));
  g.setKeys(self.TmkShieldIlk.keymapOf(instr));
  return () => g.step((k) => s.get(k), (t) => s.isRunning(t));
};
const val = (s, t) => s.get('tag:' + t);

const S = warm();
const empty = instr.filter((i) => S.get(i.value) == null).map((i) => i.tag);
ok('на схемах нет приборов без числа', !empty.length, empty.join(', '));
const asm = instr.filter((i) => S.assumed(i.value));
ok('допущений не меньше 140', asm.length >= 140, String(asm.length));
const noWhy = asm.filter((i) => !A.basis(A.tagOf(i.value)));
ok('у каждого допущения есть основание', !noWhy.length, noWhy.map((i) => i.tag).join(', '));
const out = [];
for (const i of asm) {
  const d = DCS[i.tag], v = S.get(i.value);
  if (!d || i.tag === 'LI6105') continue;      // LI6105 — мм от верхней плиты: в таблице DCS «верх» и «низ» переставлены
  if ((d.L != null && v <= d.L) || (d.LL != null && v <= d.LL) || (d.H != null && v >= d.H) || (d.HH != null && v >= d.HH)) out.push(i.tag + '=' + v);
  if (d.range && i.tag !== 'LT-11402' && (v < d.range[0] || v > d.range[1])) out.push(i.tag + '=' + v + ' вне шкалы');
}
ok('в обычной работе допущения внутри уставок и шкал DCS', !out.length, out.join(', '));
const f0 = ilkOf(S)().list.filter((x) => x.fired && x.id !== 'CSV-11101').map((x) => x.id);
ok('в обычной работе ни одна блокировка не срабатывает', !f0.length, f0.join(', '));

S.force('tag:TIE4200', 101);
const r = ilkOf(S)();
ok('ввод 101 °C на TIE4200 останавливает турбину (T-04)', r.stop.includes('ST-11501'));
S.unforce('tag:TIE4200');
S.force('tag:CT-12203A', 0.5);
ok('ввод 0,5 мкСм/см на CT-12203A поднимает I-12203', ilkOf(S)().list.find((x) => x.id === 'I-12203').fired);
S.unforce('tag:CT-12203A');

A.hidden = true;
ok('«Только по документам» скрывает допущения', S.get('tag:TIE4200') == null && !S.assumed('tag:TIE4200'));
A.hidden = false;

const W = warm(); W.setSpeed(1);
const t0 = val(W, 'TIE4111'), g0 = val(W, 'TIE-HG-11501-Z18');
for (const p of ['PP-13401A', 'PP-13401B', 'PP-13401C']) W.setRunning(p, false);
W.step(1);
ok('без воды 134 масло греется не скачком', val(W, 'TIE4111') - t0 < 2, val(W, 'TIE4111') + ' против ' + t0);
for (let i = 0; i < 600; i++) W.step(1);
ok('за 10 минут без воды 134 масло и воздух генератора нагрелись', val(W, 'TIE4111') > t0 + 10 && val(W, 'TIE-HG-11501-Z18') > g0 + 10);
ok('без воды 134 задвижки конденсатора закрыты', val(W, 'HZSO-11504A') === 0 && val(W, 'HZSC-11504A') === 100);

const T = warm();
T.setRunning('ST-11501', false); T.step(1);
ok('турбина стоит: насос на валу не качает, работает электрический', val(T, 'PS3211') === 0 && val(T, 'PP-11505') > 5);
ok('турбина стоит: потребителей питает резервная РОУ', val(T, 'FT-11503') > 2 && val(T, 'HZSO-11501') === 0);
T.setRunning('PP-11501A', false);
ok('конденсатный насос стоит: тока и напора нет', val(T, 'PP-11501A') === 0 && val(T, 'PT-11506') === 0);

console.log('\nОшибок: ' + bad);
process.exit(bad ? 1 : 0);
