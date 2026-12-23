'use strict';
/* Тепловой запас (twin/warm.js) и порог зажигания катализатора (twin/converter.js) на модели линии 112–114. */
const C = require('./combustion.js'), Conv = require('./converter.js'), Warm = require('./warm.js');
let bad = 0;
const f = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toString());
const ok = (c, n, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
const mk = () => { const m = C.create(); return { m, p: m.line.plant, w: m.line.plant.state.warm, N: m.line.plant.state.net, run(h) { for (let i = 0; i < h * 60; i++) m.step(60); } }; };

// 1. проектный режим тепловым запасом не сдвигается
{
  const a = mk(), b0 = a.w.brick, c0 = a.w.cat.slice(), s0 = a.N.steam;
  a.run(6);
  ok(Math.abs(a.w.brick - b0) < 0.5 && a.w.cat.every((t, i) => Math.abs(t - c0[i]) < 0.5) && Math.abs(a.N.steam - s0) < 0.1, 'проект стоит на месте 6 часов', f(a.w.brick) + ' °C, пар ' + f(a.N.steam));
}
// 2. запас тепла: вес и теплоёмкость по регламенту
ok(Math.abs(Warm.M.cat.reduce((a, b) => a + b, 0) - (206250 + 35.3 * 1260)) < 1, 'катализатор 206,25 т и шары 35,3 м³');
ok(Warm.M.brick / 1050 < 562200, 'кладка легче всей печи (562,2 т)', f(Warm.M.brick / 1050 / 1000) + ' т');
// 3. порог зажигания
ok([410, 445, 435, 415].every((t, i) => Conv.activity(i, t) === 1), 'при проектных входах слои работают полностью');
ok([0, 1, 2, 3].every((i) => Conv.activity(i, 350) === 0 && Conv.activity(i, 385) > 0 && Conv.activity(i, 385) < 1), 'при 350 °C катализатор не работает, при 385 °C — частично');
// 4. 70 % серы, полный воздух: 4-й слой остывает и работает хуже; снизили воздух — конверсия вернулась
{
  const a = mk(), x0 = a.p.state.last.conversion;
  a.m.setSulfur(0.7 * 20.48); a.run(24);
  const x1 = a.p.state.last.conversion;
  a.m.setAir(0.7); a.run(24);
  ok(x1 < x0 - 0.3, '70 % серы при полном воздухе: конверсия падает', f(x0) + ' → ' + f(x1) + ' %');
  ok(a.p.state.last.conversion > x0 - 0.1, '70 % серы и 70 % воздуха: конверсия проектная', f(a.p.state.last.conversion) + ' %');
}
// 5. сера закрыта, воздух идёт: печь остывает часами, пар кончается; воздуходувка стоит — только потери через изоляцию
{
  const a = mk();
  a.m.setSulfur(0); a.run(1);
  const t1 = a.w.brick;
  ok(a.p.state.last.conversion === 0 && a.N.steam < 20 && t1 > 600, 'час продувки без серы: пара мало, его даёт остаточное тепло кладки', f(a.N.steam) + ' т/ч, кладка ' + f(t1) + ' °C');
  a.m.setRunning('BO-11301', false); a.run(1);
  const t2 = a.w.brick; a.run(10);
  ok((t2 - a.w.brick) / 10 < 3 && a.w.brick < t2, 'стоит закрытой: остывает не быстрее 3 °C в час', f((t2 - a.w.brick) / 10));
  ok(a.m.get('tag:TE-11205A/B') > 300 && a.m.get('tag:FT-11404') === 0, 'термопара печи показывает кладку, пара нет', f(a.m.get('tag:TE-11205A/B')));
  // 6. горелки: скорость регламента, мощность не больше паспортной
  const b0 = a.w.brick;
  a.m.setRunning('BO-11301', true); a.m.setRunning('SM-11202', true); a.p.ctl.heatRate = 50; a.run(2);
  ok(Math.abs((a.w.brick - b0) / 2) <= 50.5 && a.w.brick > b0 && a.m.get('tag:FT-11203') <= Warm.BURNER['SM-11202'] / Warm.LHV + 1, 'горелка печи греет не быстрее 50 °C в час и в пределах 5 Гкал/ч', f((a.w.brick - b0) / 2) + ' °C/ч, ' + f(a.m.get('tag:FT-11203')) + ' м³/ч');
}
if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nТепловой запас и порог зажигания в порядке');
