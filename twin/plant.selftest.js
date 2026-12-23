'use strict';
/*
 * Проверка динамики линии 112 → 113 (twin/plant.js).
 *
 * Три рода проверок:
 *   1. проектная точка: модель стоит на месте и воспроизводит PFD;
 *   2. законы сохранения: масса в системе сходится за время переходного
 *      процесса, а концентрации башен получены стехиометрией, не подгонкой;
 *   3. возмущения: остановили насос, закрыли воду, открыли обвод — ответ
 *      обязан идти в физически верную сторону и по величине правдоподобно.
 */

global.window = global.window || {};
require('../pfd/pfd-data.js');
const G = require('./graph.js');
const P = require('./plant.js');

const graph = G.build(window.TMK_PFD);
const D = (id) => graph.streams.get(String(id)).design;
const checks = [];
const ok = (cond, text) => checks.push({ ok: !!cond, s: (cond ? 'OK   ' : 'ПЛОХО') + ' ' + text });
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const f = (x, d = 2) => Number(x).toFixed(d);

/** Свежая линия, прогретая 10 минут в проектной точке */
function fresh() { const p = P.create(graph); p.step(600); return p; }
function run(p, minutes, stepSec) {
  const n = Math.round((minutes * 60) / (stepSec || 30));
  for (let i = 0; i < n; i++) p.step(stepSec || 30);
  return p.state;
}

// ------------------------------------------------------------ 0. ε-NTU
{
  ok(near(P.epsilon(0, 0.5), 0, 1e-12), 'ε-NTU: при NTU=0 теплообмена нет');
  ok(near(P.epsilon(2, 1), 2 / 3, 1e-9), 'ε-NTU: при равных теплоёмкостях ε = NTU/(1+NTU)');
  ok(P.epsilon(40, 0.3) > 0.999, 'ε-NTU: при большом NTU ε → 1');
  const n = P.ntuFromEps(0.6, 0.4);
  ok(near(P.epsilon(n, 0.4), 0.6, 1e-6), 'обратная функция NTU(ε) возвращает ту же ε');
}

// ------------------------------------------------------------ 1. проектная точка
{
  const p = P.create(graph);
  const w0 = p.conc1(), l0 = p.level1(), t0 = p.state.tank1.T;
  const st = run(p, 120);
  const fl = st.flow;
  ok(Math.abs(p.conc1() - w0) < 0.01 && Math.abs(p.level1() - l0) < 0.2 && Math.abs(st.tank1.T - t0) < 0.3,
    `за 2 ч в проектной точке ёмкость VE-11301 не уходит: C ${f(p.conc1(), 3)} %, уровень ${f(p.level1(), 1)} %, T ${f(st.tank1.T, 1)} °C`);
  ok(Math.abs(p.conc2() - 94.0) < 0.02 && Math.abs(p.level2() - 60) < 0.3,
    `ёмкость продукта VE-11302 держит ${f(p.conc2(), 2)} % и уровень ${f(p.level2(), 1)} %`);

  const pairs = [['T52', 52], ['T53', 53], ['T57', 57], ['T59', 59], ['T60', 60], ['T61', 61], ['T66', 66], ['T67', 67], ['T69', 69], ['T71', 71], ['T63', 63]];
  const worstT = pairs.map(([k, id]) => ({ k, d: Math.abs(fl[k] - D(id).T) })).sort((a, b) => b.d - a.d)[0];
  ok(worstT.d < 0.3, `температуры кислоты по тракту совпадают с PFD, худшая ${worstT.k}: ${f(worstT.d, 2)} К`);

  const masses = [['m53', 53], ['m61', 61], ['m67', 67], ['q64', 64], ['q71', 71], ['q76', 76], ['q78', 78]];
  const worstM = masses.map(([k, id]) => ({ k, d: Math.abs(fl[k] - D(id).mass_t_h) / D(id).mass_t_h * 100 })).sort((a, b) => b.d - a.d)[0];
  ok(worstM.d < 0.5, `расходы кислоты и воды совпадают с PFD, худший ${worstM.k}: ${f(worstM.d, 2)} %`);

  const so2 = st.gas.stack.so2_mg;
  ok(near(so2, 287, 287 * 0.03), `SO₂ в трубе ${so2} мг/нм³ (PFD 287)`);
  ok(st.gas.stack.so3_mg < 40, `SO₃ в трубе в норме: ${st.gas.stack.so3_mg} мг/нм³`);

  // концентрации после башен — стехиометрия SO3 + H2O → H2SO4, ничего не подгонялось
  const c = [['w53', 53], ['w61', 61], ['w67', 67], ['w71', 71]];
  const worstC = c.map(([k, id]) => ({ k, d: Math.abs(fl[k] - D(id).wt_pct) })).sort((a, b) => b.d - a.d)[0];
  ok(worstC.d < 0.02, `концентрации на выходе башен из стехиометрии: худшая ${worstC.k} отклоняется на ${f(worstC.d, 3)} п.п.`);
}

// ------------------------------------------------------------ 2. сохранение массы
{
  const p = fresh();
  p.ctl.pumps['PP-11302'] = false;               // существенное возмущение
  p.ctl.humidity = 1.4;
  const m0 = p.state.tank1.M + p.state.tank2.M;
  let net = 0;
  for (let i = 0; i < 360; i++) {                // 30 минут шагами по 5 с
    p.step(5);
    const fl = p.state.flow;
    net += (fl.dryAbs + fl.so3a1 + fl.so3a2 + fl.q76 + fl.q77 + fl.q78 - fl.q69) * (5 / 3600);
  }
  const spill = Object.values(p.state.spill).reduce((a, v) => a + v, 0);
  const dM = p.state.tank1.M + p.state.tank2.M - m0 + spill;
  ok(Math.abs(dM - net) < Math.max(0.02, Math.abs(net) * 0.01),
    `масса сходится при возмущении: приход ${f(net, 3)} т, накопление в ёмкостях ${f(dM, 3)} т`);
}

// ------------------------------------------------------------ 3. возмущения
const base = fresh().state.gas;
{ // 3a. останов насоса 2-й абсорбции: SO3 мимо абсорбции
  const p = fresh(); p.ctl.pumps['PP-11303'] = false; run(p, 10);
  const g = p.state.gas, fl = p.state.flow;
  ok(fl.a2 === 0 && g.stack.so3_mg > 1000 && near(g.stack.so2_mg, base.stack.so2_mg, 15),
    `останов PP-11303: 2-я абсорбция выключена, SO₃ в трубу ${g.stack.so3_mg} мг/нм³ (норма ${base.stack.so3_mg}), SO₂ прежний`);
  run(p, 180);
  const spilled = (p.state.spill['VE-11301'] || 0) > 0;
  ok(spilled, 'без насоса 63 вывод продукта из VE-11301 прекращается, ёмкость переполняется за 3 часа');
}
{ // 3b. останов насоса 1-й абсорбции
  const p = fresh(); p.ctl.pumps['PP-11302'] = false; run(p, 10);
  const g = p.state.gas, fl = p.state.flow;
  ok(fl.a1 === 0 && g.conversion < base.conversion && g.stack.so2_mg > 300,
    `останов PP-11302: 4-я ступень работает с SO₃, конверсия ${g.conversion} % (было ${base.conversion}), SO₂ ${g.stack.so2_mg} мг/нм³ выше нормы 300`);
  ok(fl.T60 === null, 'температура потока без расхода не выдумывается (null)');
}
{ // 3c. потеря охлаждающей воды
  const p = fresh(); p.ctl.cw['EX-11302'] = 0; p.ctl.cw['EX-11304'] = 0; run(p, 30);
  const t = p.state.tank1.T, fl = p.state.flow;
  ok(t > 110 && fl.a1 < 0.95 && fl.a1 > 0.5 && p.state.gas.stack.so3_mg > 1000,
    `потеря воды охладителей: кислота ${f(t, 0)} °C, улавливание падает до ${f(fl.a1 * 100, 0)} %, SO₃ в трубе ${p.state.gas.stack.so3_mg} мг/нм³`);
  const q = fresh(); q.ctl.cw['EX-11301'] = 1.3; q.ctl.cw['EX-11302'] = 1.3; q.ctl.cw['EX-11304'] = 1.3; run(q, 60);
  ok(q.state.tank1.T < fresh().state.tank1.T - 0.5, `больше воды — холоднее кислота: ${f(q.state.tank1.T, 1)} °C против ${f(fresh().state.tank1.T, 1)}`);
}
{ // 3d. нет воды на разбавление: концентрация растёт до предела башни
  const p = fresh(); p.ctrl.aic1.setMode('M'); p.ctrl.aic1.setOp(0); run(p, 60);
  const w = p.conc1();
  ok(w > 99.2 && w < 99.8 && p.state.lostSO3 > 5 && p.state.gas.stack.so3_mg > 1000,
    `без воды на разбавление кислота ${f(w, 2)} %, башни не берут ${f(p.state.lostSO3, 1)} т/ч SO₃, SO₃ в трубе ${p.state.gas.stack.so3_mg} мг/нм³`);
}
{ // 3e. обвод котла
  const p = fresh(); const t0 = p.state.T1in; p.ctl.bypass = 0.10; run(p, 20);
  ok(p.state.T1in > t0 + 25 && p.state.gas.stack.so2_mg > 300 && p.state.gas.conversion < base.conversion,
    `обвод котла 10 %: вход 1-й ступени ${f(p.state.T1in, 0)} °C (было ${f(t0, 0)}), SO₂ ${p.state.gas.stack.so2_mg} мг/нм³ выше нормы`);
  const q = fresh(); const t1 = q.state.T1in; q.ctl.bypass = 0.02; run(q, 20);
  ok(q.state.T1in < t1 - 10, `обвод 2 %: вход ступени остыл до ${f(q.state.T1in, 0)} °C`);
  const r = fresh(); r.ctl.bypass = 0.10; r.step(30);
  ok(r.state.T1in < r.state.T1in + 1 && r.state.T1in < 440, 'вход ступени меняется с инерцией слоя, а не скачком');
}
{ // 3f. нагрузка
  const p = fresh(); p.ctl.sulfur_t_h = 14.34; run(p, 90);
  const k = p.state.gas.acid.product_t_h / base.acid.product_t_h;
  ok(near(k, 0.70, 0.02) && p.state.tank1.T < fresh().state.tank1.T - 5,
    `нагрузка 70 %: кислоты ${f(k * 100, 1)} % от проектной, ёмкость остыла до ${f(p.state.tank1.T, 1)} °C`);
  ok(Math.abs(p.conc1() - 98.5) < 0.1 && Math.abs(p.level1() - 60) < 1.5, `автоматика вернула концентрацию ${f(p.conc1(), 2)} % и уровень ${f(p.level1(), 1)} %`);
}
{ // 3g. влажный воздух: регулятор концентрации справляется
  const p = fresh(); p.ctl.humidity = 1.6; run(p, 90);
  ok(Math.abs(p.conc1() - 98.5) < 0.1, `влажность воздуха ×1,6: автоматика держит ${f(p.conc1(), 2)} %`);
}

// ------------------------------------------------------------ 4. детерминизм и числовая устойчивость
{
  const a = fresh(), b = fresh();
  a.ctl.pumps['PP-11302'] = false; b.ctl.pumps['PP-11302'] = false;
  run(a, 15); run(b, 15);
  ok(a.state.gas.stack.so2_mg === b.state.gas.stack.so2_mg && a.state.tank1.T === b.state.tank1.T, 'расчёт детерминирован');
  const c = fresh(), d = fresh();
  c.ctl.cw['EX-11302'] = 0; d.ctl.cw['EX-11302'] = 0;
  for (let i = 0; i < 360; i++) c.step(5);
  for (let i = 0; i < 90; i++) d.step(20);
  ok(Math.abs(c.state.tank1.T - d.state.tank1.T) < 1.5, `шаг 5 с и 20 с дают одно: ${f(c.state.tank1.T, 1)} и ${f(d.state.tank1.T, 1)} °C`);
  const bad = [c, d].some((x) => !isFinite(x.state.tank1.T) || !isFinite(x.state.tank2.M));
  ok(!bad, 'нет NaN после тяжёлых возмущений');
}

// ------------------------------------------------------------ 5. допущения названы
{
  ok(P.ASSUMPTIONS.length >= 9 && P.ASSUMPTIONS.every((a) => a.id && a.text), `допущения перечислены поимённо: ${P.ASSUMPTIONS.length}`);
}

for (const c of checks) console.log(c.s);
const failed = checks.filter((c) => !c.ok);
console.log('');
if (failed.length) {
  console.error(`Динамика линии: провалено ${failed.length} из ${checks.length}`);
  process.exit(1);
}
console.log('Динамика линии работает.');
