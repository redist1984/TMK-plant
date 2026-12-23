'use strict';
// Проверки адаптера живых значений: проектная точка и возмущения.
// Запуск: node process/live.selftest.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// pfd-data.js — браузерный файл (window.TMK_PFD = ...): читаем его так же, как страница.
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'pfd', 'pfd-data.js'), 'utf8'), ctx);
const PFD = ctx.window.TMK_PFD;
const Live = require('./live.js');

let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK    ' : 'FAIL  ') + m); if (!c) fail++; };
const pct = (a, b) => (b === 0 ? Math.abs(a) : Math.abs(a - b) / Math.abs(b) * 100);
const all = (lv) => [...lv.graph.streams.keys()].map((id) => lv.stream(id));

const lv = Live.create(PFD);

// 1. Проектная точка: каждый поток с моделью совпадает с PFD
{
  let worst = { id: null, d: 0 };
  let n = 0;
  for (const s of all(lv)) {
    if (s.src.mass === 'design' || s.src.mass === 'none' || !s.design.mass) continue;
    n++;
    const d = pct(s.mass, s.design.mass);
    if (d > worst.d) worst = { id: s.id, d };
  }
  ok(n >= 50 && worst.d < 5, `расходы ${n} потоков в проектной точке совпадают с PFD, худший поток ${worst.id}: ${worst.d.toFixed(2)} % (продувка 2,55 против 2,63 — известное расхождение heat.js)`);
}
// 2. Температуры, которые считает модель
{
  let worst = { id: null, d: 0 }, n = 0;
  for (const s of all(lv)) {
    if (s.src.T !== 'calc' || s.design.T == null || s.note === 'suspect') continue;
    n++;
    const d = Math.abs(s.T - s.design.T);
    if (d > worst.d) worst = { id: s.id, d };
  }
  ok(n >= 15 && worst.d < 20, `температуры ${n} потоков считаются моделью, худшее отклонение от PFD — поток ${worst.id}: ${worst.d.toFixed(1)} К`);
}
// 3. 4-й слой: вход 415 °C (поток 19), выход считается моделью и совпадает с PFD 435 °C
{
  const s20 = lv.stream(20);
  ok(s20.note == null && s20.src.T === 'calc' && Math.abs(s20.T - s20.design.T) < 5,
    `поток 20 (выход 4-й ступени): расчёт ${Math.round(s20.T)} °C, PFD ${s20.design.T} °C`);
}
// 4. Источник указан у каждого числа, NaN нет
{
  let bad = 0;
  for (const s of all(lv)) {
    for (const k of ['mass', 'T']) {
      if (s[k] != null && !isFinite(s[k])) bad++;
      if (!['calc', 'scaled', 'design', 'none'].includes(s.src[k])) bad++;
    }
  }
  ok(bad === 0, 'у каждого числа есть источник, NaN нет');
}
// 5. Состав газа: баланс по сере через SO2+SO3 в потоках печь → труба
{
  const a = lv.stream(5).comp, b = lv.stream(24).comp, p = lv.stream(23).comp;
  const sIn = a.SO2 + a.SO3;
  const acid = lv.plant.state.gas.acid.so3_to_acid1_kmol * 22.414 + lv.plant.state.gas.acid.so3_to_acid2_kmol * 22.414;
  const sOut = b.SO2 + b.SO3 + acid;
  ok(pct(sOut, sIn) < 0.5, `сера сходится: печь ${sIn.toFixed(0)} нм³/ч = труба + кислота ${sOut.toFixed(0)} (${pct(sOut, sIn).toFixed(2)} %)`);
  const so3In2 = lv.plant.state.gas.stages[3].so3_out;
  ok(lv.stream(17).comp.SO3 < 1 && p.SO3 < so3In2 * 0.005, `после абсорбций SO₃ в газе почти нет: ${lv.stream(17).comp.SO3.toFixed(2)} и ${p.SO3.toFixed(2)} нм³/ч (проскок 2-й башни ${(p.SO3 / so3In2 * 100).toFixed(2)} %)`);
}
// 6. Нагрузка 70 %
{
  const l2 = Live.create(PFD);
  l2.scenario('load70'); l2.step(3 * 3600);
  const rS = l2.stream(50).mass / lv.stream(50).mass;
  ok(Math.abs(rS - 0.7) < 0.01, `нагрузка 70 %: сера ${(rS * 100).toFixed(1)} % от проекта`);
  const mi = l2.stream(4).mass, mo = l2.stream(5).mass;
  ok(Math.abs(mo - mi - l2.ctl.sulfur_t_h) / mo < 0.005, `масса через печь сходится: воздух ${mi.toFixed(1)} + сера ${l2.ctl.sulfur_t_h.toFixed(1)} = газ ${mo.toFixed(1)} т/ч`);
  // воздух за серой не следует (ответ владельца): расход воздуха проектный,
  // избыток воздуха растёт, печь холоднее проектной
  const ra = l2.stream(4).nm3 / lv.stream(4).nm3;
  ok(Math.abs(ra - 1) < 0.01, `воздух от серы не зависит: ${(ra * 100).toFixed(1)} % от проекта`);
  const tf = l2.stream(5).T, tf0 = lv.stream(5).T;
  ok(tf < tf0 - 150, `температура печи при 70 % ниже: ${tf.toFixed(0)} °C (проект ${tf0.toFixed(0)} °C)`);
  ok(l2.stream(64).mass < lv.stream(64).mass * 0.8, `товарная кислота упала: ${l2.stream(64).mass.toFixed(1)} т/ч против ${lv.stream(64).mass.toFixed(1)}`);
}
// 7. Останов насоса: потока нет, температуры нет, число не выдумывается
{
  const l2 = Live.create(PFD);
  l2.scenario('pp3'); l2.step(600);
  const s = l2.stream(63);
  ok(s.mass === 0 && s.T === null && s.src.T === 'none', 'останов PP-11303: поток 63 = 0, температуры нет (null, не «температура ёмкости»)');
  ok(l2.activeAlarms().some((a) => a.id === 'so3' || a.id === 'stack'), 'останов PP-11303 даёт тревогу по выбросу');
  ok(l2.node('PP-11303').running === false, 'насос в аппаратах показан остановленным');
}
// 8. Потеря воды: кислота горячее, вода на выходе не течёт
{
  const l2 = Live.create(PFD);
  l2.scenario('cw0'); l2.step(1800);
  ok(l2.stream(81).mass === 0 && l2.stream(82).T === null, 'вода закрыта: расход 0, температуры воды нет');
  ok(l2.plant.state.tank1.T > lv.plant.state.tank1.T + 3, `кислота в VE-11301 нагрелась: ${l2.plant.state.tank1.T.toFixed(1)} °C против ${lv.plant.state.tank1.T.toFixed(1)}`);
}
// 9. Время и история
{
  const l2 = Live.create(PFD);
  l2.step(3600);
  ok(Math.abs(l2.time() - 3600) < 1e-6, 'модельное время идёт: 3600 с');
  ok(l2.series('so2').length >= 50, `история пишется: ${l2.series('so2').length} точек за час`);
  const a = Live.create(PFD), b = Live.create(PFD);
  a.scenario('bypass'); b.scenario('bypass');
  a.step(1200); b.step(1200);
  ok(a.stream(9).T === b.stream(9).T, 'расчёт детерминирован');
}
// 10. Допущения доступны для показа на схеме
ok(Array.isArray(lv.ASSUMPTIONS) && lv.ASSUMPTIONS.length >= 10, `допущения модели доступны для схемы: ${lv.ASSUMPTIONS.length}`);

// 11. Цепочка 111 → склад → печь → кислота
{
  const base = Live.create(PFD);
  base.step(3600 * 5);
  ok(Math.abs(base.feed.levelPct() - 60) < 0.01, 'проектный режим: склад серы стоит на месте');
  const acid0 = base.plant.state.gas.acid.product_t_h;

  const m = Live.create(PFD);
  m.scenario('melt0'); m.step(3600 * 5);
  ok(m.feed.levelPct() < 60 && m.feed.levelPct() > 50, `после 5 ч без плавления запас убыл: ${m.feed.levelPct().toFixed(1)} %`);
  ok(Math.abs(m.plant.state.gas.acid.product_t_h - acid0) < 0.05, 'кислота ещё не заметила остановки: линия живёт на запасе');
  ok(m.feed.hoursLeft() > 100, `запаса хватит ещё на ${m.feed.hoursLeft().toFixed(0)} ч`);

  const L = Live.create(PFD);
  L.scenario('lowstock');
  L.step(60);
  ok(!L.activeAlarms().some((a) => a.id === 'stock'), 'при 12 % запаса тревоги по уровню 10 % ещё нет');
  L.step(3600 * 6);
  ok(L.activeAlarms().some((a) => a.id === 'stock'), `через 6 ч запас ${L.feed.levelPct().toFixed(1)} %: тревога по уровню VE-12201`);
  L.step(3600 * 40);
  ok(L.feed.state.inv_t < 1e-6, 'склад опустошён');
  ok(L.plant.ctl.sulfur_t_h < 1e-6, 'сера на горелку не поступает');
  ok(L.plant.state.gas.acid.product_t_h < 0.5, `кислота упала до ${L.plant.state.gas.acid.product_t_h.toFixed(2)} т/ч`);
  ok(L.activeAlarms().some((a) => a.id === 'starve'), 'тревога: горелка получает меньше заданного');

  const p70 = Live.create(PFD);
  p70.scenario('load70'); p70.step(3600);
  ok(Math.abs(p70.plant.ctl.sulfur_t_h - 20.48 * 0.7) < 1e-6, 'нагрузка 70 %: задание насоса идёт через склад на печь');
}

if (fail) { console.log('\nПровалено проверок: ' + fail); process.exit(1); }
console.log('\nАдаптер живых значений работает.');
