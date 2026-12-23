'use strict';
/* Ручной ввод по роли прибора (twin/manual.js): прогон на настоящей сводной модели «Схем» — makeAllSim из scheme.html. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
const page = fs.readFileSync(path.join(ROOT, 'scheme.html'), 'utf8'), ctx = globalThis;
ctx.self = ctx; ctx.window = ctx; ctx.location = { search: '' };
for (const m of page.matchAll(/<script src="((?:twin|pfd|process|scheme)\/[^"]+)"><\/script>/g)) {
  if (/render|shield-src|popup/.test(m[1])) continue;
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'), { filename: m[1] });
}
vm.runInThisContext(page.slice(page.indexOf('function makeAllSim()'), page.indexOf('/* компактная шапка: «▴»'))
  + '\nself.mk = () => withReserve(makeAllSim());');

const S = ctx.mk(), near = (a, b, d) => a != null && Math.abs(a - b) <= d, f = (v) => (v == null ? 'нет' : (+v).toFixed(1));
const run = (h) => { for (let i = 0; i < h * 12; i++) S.step(5); };
S.setSpeed(60); run(2);
const base = { sulfur: S.get('tag:FT-11202'), steam: S.get('tag:FT-11404'), melt: S.get('melt.sulfur'), store: S.get('level:LT-12201A') };

// подача ленты: плавление, печь, пар, склад
S.force('conv:CV-12101B', 25); run(5);
ok('25 т/ч на весах: в плавление идёт сумма двух лент', near(S.get('melt.sulfur'), 35.24, 0.1), f(S.get('melt.sulfur')) + ' т/ч');
ok('25 т/ч на весах: печь, пар и склад отвечают', S.get('tag:FT-11202') > base.sulfur + 0.3 && S.get('tag:FT-11404') > base.steam + 2 && S.get('level:LT-12201A') > base.store + 50,
  'пар ' + f(S.get('tag:FT-11404')) + ' т/ч, склад ' + f(S.get('level:LT-12201A')) + ' мм');
ok('подача ленты — задание, а не показание датчика', S.inputKind('conv:CV-12101B') === 'set' && !S.isSensor('conv:CV-12101B'));
S.unforce('conv:CV-12101B'); run(5);
ok('«СНЯТЬ» возвращает прежнюю подачу', near(S.get('melt.sulfur'), base.melt, 0.05) && near(S.get('tag:FT-11404'), base.steam, 0.5), f(S.get('melt.sulfur')) + ' т/ч');
S.force('conv:CV-12101A', 500); S.step(1);
ok('больше паспорта ленты задать нельзя', near(S.get('conv:CV-12101A'), 70, 0.1), f(S.get('conv:CV-12101A')) + ' т/ч');
S.unforce('conv:CV-12101A'); run(2);

// сера и воздух на печь
S.force('tag:FT-11202', 8); run(2);
ok('меньше серы на печь — меньше пара', S.get('tag:FT-11404') < base.steam * 0.8, f(S.get('tag:FT-11404')) + ' т/ч');
S.unforce('tag:FT-11202');
const t0 = S.get('tag:TE-11201'), air = S.get('tag:FT-11301');
S.force('tag:FT-11301', air * 0.9); run(2);
ok('меньше воздуха — печь горячее', S.get('tag:TE-11201') > t0 + 20, f(S.get('tag:TE-11201')) + ' °C');
S.unforce('tag:FT-11301'); run(2);
ok('сняли — расход воздуха прежний', near(S.get('tag:FT-11301'), air, air * 0.005), f(S.get('tag:FT-11301')));

// уровень: запас меняется один раз, дальше ведёт баланс
S.force('level:LT-12201A', 3000); S.step(1);
ok('уровень — запас в аппарате', S.inputKind('level:LT-12201A') === 'level' && near(S.get('level:LT-12201A'), 3000, 30), f(S.get('level:LT-12201A')) + ' мм');
S.unforce('level:LT-12201A'); S.step(1);
ok('«СНЯТЬ» запас назад не возвращает', near(S.get('level:LT-12201A'), 3000, 60));

// температура: показание датчика, процесс не меняется
const st = S.get('tag:FT-11404');
S.force('tag:TE-11208', 700); run(1);
ok('температура — показание датчика: число держится, процесс прежний', S.isSensor('tag:TE-11208') && S.get('tag:TE-11208') === 700 && near(S.get('tag:FT-11404'), st, 1));
ok('список показаний, введённых вручную', S.sensors().includes('tag:TE-11208'));
S.unforce('tag:TE-11208');
ok('сняли — снова расчёт', S.get('tag:TE-11208') < 640 && S.sensors().length === 0, f(S.get('tag:TE-11208')) + ' °C');

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nРучной ввод меняет процесс по роли прибора');
