#!/usr/bin/env node
/* «Ход процесса»: приборы и аппараты есть на схеме отделения, рисунок строится, надписи переведены. */
'use strict';
const fs = require('fs'), path = require('path');
const M = require('./process-map.js'), { tr } = require('./uz.js');
let bad = 0, n = 0;
const ok = (name, v) => { n++; if (!v) { bad++; console.log('✖ ' + name); } };
const load = (c) => JSON.parse(fs.readFileSync(path.join(__dirname, 'dept-' + c + '.json'), 'utf8'));
const codes = fs.readdirSync(__dirname).map((f) => (/^dept-(\w+)\.json$/.exec(f) || [])[1]).filter(Boolean);
ok('у каждого отделения есть вид «Ход процесса»', codes.every((c) => M.codes().includes(c)));
const colors = {};
const ctxOf = (d, get, ref) => ({ get, ref: ref || get, instr: (t) => d.instr.find((i) => i.tag === t), kind: () => 'vessel', alarm: () => false,
  run: () => true, refRun: () => true, causes: () => [], colors, tr: (s) => s });
for (const c of M.codes()) {
  const d = load(c), k = M.contents(c), it = new Set(d.instr.map((i) => i.tag)), eq = new Set(d.equipment.map((e) => e.tag));
  k.tags.forEach((t) => ok(c + ': прибора ' + t + ' нет на схеме', it.has(t)));
  k.units.forEach((t) => ok(c + ': аппарата ' + t + ' нет на схеме', eq.has(t)));
  k.keys.forEach((t) => ok(c + ': ключ ' + t, /^(level:LT-\d{5}|calc:\w+|melt\.sulfur|tag:FT-\d{5})$/.test(t)));
  k.text.forEach((t) => ok(c + ': нет перевода «' + t + '»', !/[а-яё]/i.test(tr(t))));
  const m = M.draw(c, ctxOf(d, () => 100));
  ok(c + ': рисунок', m.w === 1600 && m.h > 300 && !/NaN|undefined/.test(m.svg));
  const e = M.draw(c, ctxOf(d, () => null));
  ok(c + ': без данных чисел нет', !/NaN|undefined/.test(e.svg) && (!k.tags.length || e.svg.includes('нет данных')));
}
M.UI.forEach((t) => ok('нет перевода «' + t + '»', !/[а-яё]/i.test(tr(t))));
// отклонение от проекта видно, проектный режим — без отметок
{
  const d = load('112');
  const m = M.draw('112', ctxOf(d, (k) => (k === 'tag:TE-11205A/B' ? 800 : 100), (k) => (k === 'tag:TE-11205A/B' ? 1077 : 100)));
  ok('отклонение печи отмечено', /st-dev/.test(m.svg) && m.svg.includes('Печь 800 °C (проект 1077)'));
  ok('проектный режим без отметок', !/st-dev|st-bad/.test(M.draw('112', ctxOf(d, () => 100)).svg));
  const p = load('113'), x = ctxOf(p, () => 100); x.run = (t) => t !== 'PP-11303';
  ok('остановленный насос — красный', /st-bad/.test(M.draw('113', x).svg));
}
// режимы: тепло, сравнение, своя строка; кадры содержат всё, что читает рисунок
{
  const d = load('all'), h = ctxOf(d, () => 20); h.heat = true;
  const m = M.draw('all', h);
  ok('тепло: стрелки и доли', /20,0 МВт/.test(m.svg) && m.svg.includes('Реакции дали 40,0 МВт') && !/NaN|undefined/.test(m.svg));
  const z = ctxOf(d, () => null); z.heat = true;
  ok('тепло без данных', !/NaN|undefined/.test(M.draw('all', z).svg));
  const names = M.ALL.blocks.map((b) => b[6]);
  Object.keys(M.HEAT.blocks).forEach((n) => ok('тепло: блока «' + n + '» нет на обзоре', names.includes(n)));
  const x = ctxOf(d, () => 80, () => 100); x.two = true; x.refName = 'сравнение';
  ok('сравнение: два числа', /80[^<]* \| 100/.test(M.draw('all', x).svg));
  const w = M.wanted(), asked = new Set(), all = new Set(w.keys.concat(w.tags.map((t) => (d.instr.find((i) => i.tag === t) || {}).value)));
  for (const c of M.codes()) M.draw(c, ctxOf(d, (k) => { asked.add(k); return 1; }));
  M.draw('all', Object.assign(ctxOf(d, (k) => { asked.add(k); return 1; }), { heat: true }));
  asked.forEach((k) => ok('кадр без ключа ' + k, all.has(k)));
  const o = ctxOf(d, () => 100); o.own = () => ({ cls: 'bad', head: 'Авария', lines: [['Началось:', ['а'], ' '], ['Дальше:', ['б', 'в'], ' → ']] });
  ok('своя строка', M.draw('all', o).svg.includes('Дальше: б → в'));
}
ok('температура: порог 3 %', !M.deviates(1050, 1077, '°C') && M.deviates(1040, 1077, '°C'));
ok('уровень с проектом не сравнивается', !M.deviates(100, 7000, 'мм'));
ok('числа', M.fmt(130220, 'нм³/ч') === '130\u00a0220' && M.fmt(6.6, 'МПа') === '6,60' && M.fmt(0, 'т/ч') === '0');
if (bad) { console.log('✖ ошибок: ' + bad); process.exit(1); }
console.log('✔ «Ход процесса»: проверок ' + n + ', видов ' + M.codes().length);
