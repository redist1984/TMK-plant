'use strict';
/*
 * Склад серы VE-12201: баланс, опустошение, переполнение.
 *   node twin/feed.selftest.js
 */
const F = require('./feed.js');
let failed = 0;
const ok = (name, cond, extra) => {
  if (!cond) failed++;
  console.log((cond ? 'OK   ' : 'ПЛОХО') + ' ' + name + (extra != null ? ' — ' + extra : ''));
};
const H = 3600;

// 1. проектный режим: приход = расход, запас стоит
let f = F.create();
f.step(10 * H);
ok('в проектном режиме запас не меняется', Math.abs(f.levelPct() - 60) < 0.01, f.levelPct().toFixed(3) + ' %');
ok('расход на горелку равен заданию', Math.abs(f.state.flow_t_h - 20.48) < 1e-9);

// 2. остановка плавления: линия живёт на запасе
f = F.create();
f.state.melt_t_h = 0;
f.step(10 * H);
const expected10 = F.CAP_T * 0.6 - 20.48 * 10;
ok('через 10 ч запас убыл ровно на расход горелки', Math.abs(f.state.inv_t - expected10) < 1e-6, f.state.inv_t.toFixed(1) + ' т');
ok('горелка за это время не заметила остановки', Math.abs(f.state.flow_t_h - 20.48) < 1e-9);
const hl = f.hoursLeft();
ok('оценка часов до опустошения = запас / расход', Math.abs(hl - f.state.inv_t / 20.48) < 1e-6, hl.toFixed(1) + ' ч');

// 3. запас кончился: горелка получает только приход
f = F.create({ fill: 0.01 });
f.state.melt_t_h = 8;
f.step(30 * H);
ok('склад пуст', f.state.inv_t < 1e-6, f.state.inv_t.toFixed(3) + ' т');
ok('расход на горелку ограничен приходом', Math.abs(f.state.flow_t_h - 8) < 1e-6, f.state.flow_t_h.toFixed(3) + ' т/ч');

// 4. переполнение: плавильня сбрасывает подачу
f = F.create({ fill: 0.94 });
f.state.melt_t_h = 45;
f.step(200 * H);
ok('уровень не выше предела 95 %', f.levelPct() <= 95 + 1e-6, f.levelPct().toFixed(2) + ' %');
ok('приход свёлся к расходу горелки', Math.abs(f.state.inflow_t_h - f.state.flow_t_h) < 1e-3, f.state.inflow_t_h.toFixed(3) + ' т/ч');

// 5. масса сохраняется
f = F.create();
f.state.melt_t_h = 30; f.state.demand_t_h = 15;
const m0 = f.state.inv_t;
f.step(20 * H);
ok('приход − расход = изменение запаса', Math.abs((f.state.inv_t - m0) - (30 - 15) * 20) < 1e-6, (f.state.inv_t - m0).toFixed(1) + ' т');

// 6. не зависит от размера шага
const a = F.create(), b = F.create();
a.state.melt_t_h = b.state.melt_t_h = 5;
a.step(5 * H); for (let i = 0; i < 300; i++) b.step(60);
ok('результат не зависит от разбиения шага', Math.abs(a.state.inv_t - b.state.inv_t) < 1e-6);

// 7. пар на плавление
f = F.create();
// проект: на плавление ≈1,4 т/ч пара 0,8 МПа изб. (twin/melt.js); с теплотой конденсации
// при 0,9 МПа абс. (2030 кДж/кг, регламент: пар 0,75÷0,8 МПа, 175÷180 °C) выходит 1,41 т/ч
ok('пар на плавление при проектном расходе ≈ 1,4 т/ч', Math.abs(f.steam08() - 1.4) < 0.02, f.steam08().toFixed(3));
f.state.inflow_t_h = 0;
ok('нет плавления — нет пара', f.steam08() === 0);

ok('допущения перечислены поимённо', F.ASSUMPTIONS.length === 4 && F.ASSUMPTIONS.every((x) => x.id && x.text));
if (failed) { console.log('\nПровалено: ' + failed); process.exit(1); }
console.log('\nСклад серы считается.');
