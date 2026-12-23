'use strict';
/*
 * Сверка констант двойника с первоисточниками (проверка расчётов 22.12.2026).
 *
 * Остальные selftest-ы сравнивают модель с её же проектной точкой и не видели ошибок
 * в свойствах газа, размерах ёмкостей и единицах. Здесь справочные и паспортные числа
 * записаны отдельно от модели:
 *   - газ — NIST Chemistry WebBook, уравнения Шомейта (коэффициенты A…H и G);
 *   - размеры и мощности — регламент, перечень оборудования (стр. указаны);
 *   - потоки — PFD WZ-POT-262;
 *   - двигатели, приборы и клапаны 111 — чертежи поставщиков, 3147-5D100.2-11, 3147-5N111-03.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const C = require('./heatcap.js'), Conv = require('./converter.js'), Model = require('./model.js');
const Temps = require('./temps.js'), Plant = require('./plant.js'), Tank = require('./tank.js');
const Thermal = require('./thermal.js'), Water = require('./water.js'), Heat = require('./heat.js');
const Acid = require('./acidstore.js'), Air = require('./air.js'), Turbine = require('./turbine.js');
const Comb = require('./combustion.js'), B = require('./balance.json');

let failed = 0;
const ok = (n, c, e) => { if (!c) failed++; console.log((c ? 'OK   ' : 'ПЛОХО') + ' ' + n + (e != null ? ' — ' + e : '')); };
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;

/* ------------------------------------------------ 1. свойства газа, NIST */
// [Tmax, A, B, C, D, E, F, G], t = T/1000
const N = {
  N2: [[500, 28.98641, 1.853978, -9.647459, 16.63537, 0.000117, -8.671914, 226.4168], [2000, 19.50583, 19.88705, -8.598535, 1.369784, 0.527601, -4.935202, 212.39]],
  O2: [[700, 31.32234, -20.23531, 57.86644, -36.50624, -0.007374, -8.903471, 246.7945], [2000, 30.03235, 8.772972, -3.988133, 0.788313, -0.741599, -11.32468, 236.1663]],
  SO2: [[1200, 21.43049, 74.35094, -57.75217, 16.35534, 0.086731, -305.7688, 254.8872], [6000, 57.48188, 1.009328, -0.07629, 0.005174, -4.045401, -324.414, 302.7798]],
  SO3: [[1200, 24.02503, 119.4607, -94.38686, 26.96237, -0.117517, -407.8526, 253.5186], [6000, 81.99008, 0.622236, -0.12244, 0.008294, -6.703688, -437.659, 330.9264]],
};
const seg = (k, T) => N[k].find((s) => T <= s[0]);
const cpN = (k, T) => { const [, a, b, c, d, e] = seg(k, T), t = T / 1000; return a + b * t + c * t * t + d * t ** 3 + e / (t * t); };
const hN = (k, T) => { const [, a, b, c, d, e, f] = seg(k, T), t = T / 1000; return a * t + b * t * t / 2 + c * t ** 3 / 3 + d * t ** 4 / 4 - e / t + f; };
const sN = (k, T) => { const [, a, b, c, d, e, , g] = seg(k, T), t = T / 1000; return a * Math.log(t) + b * t + c * t * t / 2 + d * t ** 3 / 3 - e / (2 * t * t) + g; };
for (const k of Object.keys(N)) {
  let w = 0;
  for (let T = 320; T <= 1480; T += 20) w = Math.max(w, Math.abs(C.cp(k, T) / cpN(k, T) - 1) * 100);
  ok('теплоёмкость ' + k + ' — NIST, 320…1480 K', w < 1.5, 'худшее отклонение ' + w.toFixed(2) + ' %');
}
{
  let w = 0;
  for (let T = 680; T <= 1000; T += 20) {
    const dH = hN('SO3', T) - hN('SO2', T) - 0.5 * hN('O2', T), dS = sN('SO3', T) - sN('SO2', T) - 0.5 * sN('O2', T);
    w = Math.max(w, Math.abs(Conv.Kp(T) / Math.exp(-(dH * 1000 - T * dS) / (8.314462 * T)) - 1) * 100);
  }
  ok('константа равновесия SO₂ + ½O₂ ⇌ SO₃ — NIST, 680…1000 K', w < 1, 'худшее отклонение ' + w.toFixed(2) + ' %');
}
const m = Model.solve({});
{
  const p = Temps.gasPath(m).points;
  for (const [id, T] of [['stage1', 608], ['stage2', 518], ['stage3', 457], ['stage4', 435]]) {
    const v = p.find((x) => x.id === id).t;
    ok('выход слоя ' + id.slice(5) + ' по PFD ' + T + ' °C', near(v, T, 2), v + ' °C');
  }
}
const g = B.gas_streams;
const convPfd = (1 - g['20'].SO2 / g['5'].SO2) * 100;
ok('конверсия — до щелочной очистки (PFD, потоки 5 и 20)', near(m.conversion, convPfd, 0.02), m.conversion + ' % против ' + convPfd.toFixed(2));

/* ------------------------------------------------ 2. ёмкости, регламент */
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'pfd', 'pfd-data.js'), 'utf8'), ctx);
const PFD = ctx.window.TMK_PFD.streams;
const plant = Plant.create(require('./graph.js').build(ctx.window.TMK_PFD));
ok('VE-11301 — 93 м³ (стр. 200)', plant.params.vol1 === 93);
ok('VE-11302 — 39,7 м³ (стр. 201)', plant.params.vol2 === 39.7);
{
  const a = Acid.create(), l0 = a.solve().levelMm;
  for (let i = 0; i < 36000; i++) a.step();
  // два резервуара Ø24 м (стр. 219), приход — поток 69
  const want = (PFD['69'].th / 1.8074) * 10 / (2 * Math.PI * 144) * 1000;
  ok('склад 123: уровень за 10 ч по размерам VE-12301A/B', near(a.solve().levelMm - l0, want, want * 0.03), (a.solve().levelMm - l0) + ' мм против ' + want.toFixed(0));
}
{
  const want = 20.48 / 1.792 / (4.5 * 4.5) * 1000;              // мм/ч при полном потоке без откачки
  const t = Thermal.create(), v = t.vessels['TK-11102'], l0 = v.level;
  for (let i = 0; i < 3600; i++) t.step(1, { feed: { 'TK-11101A': 10.24, 'TK-11101B': 10.24 }, steam_t_h: 1.39, pumpOn: true, outFraction: 0 });
  ok('бак TK-11102 без отбора: уровень за 1 ч («Схемы»)', near(v.level - l0, want, 5), (v.level - l0).toFixed(0) + ' мм против ' + want.toFixed(0));
  const d = Tank.step({ level: 0 }, { qIn_t_h: 20.48, qOut_t_h: 0 }, 60).level;
  ok('то же на «Двойнике»', near(d, want, 5), d + ' мм');
  const n = Thermal.create();
  for (let i = 0; i < 3600; i++) n.step(1, { feed: { 'TK-11101A': 10.24, 'TK-11101B': 10.24 }, steam_t_h: 1.39, pumpOn: true });
  ok('баки 111 стоят последовательно: через каждый идёт весь поток', ['TK-11102', 'TK-11104', 'TK-11103', 'TK-11105'].every((k) => near(n.vessels[k].qIn, 20.48, 0.01)));
}

/* ------------------------------------------------ 3. механизмы и вода */
{
  const a = Air.create().solve();
  ok('компрессор: 17,1 м³/мин (стр. 228) не меньше 15 Нм³/мин (п. 4.2.14)', a.q >= 900 && a.q < 1000, a.q.toFixed(0) + ' Нм³/ч');
  ok('компрессор: мощность в пределах двигателя 90 кВт (стр. 228)', a.power * 1000 > 60 && a.power * 1000 < 90, (a.power * 1000).toFixed(0) + ' кВт');
  const sb = require('./startboiler.js');
  ok('пусковой котёл: 10 т/ч, 1,25 МПа, 194 °C (стр. 226), газ 850 м³/ч (стр. 227)', sb.DESIGN.steam_t_h === 10 && near(sb.tSat(1.25), 194, 1) && sb.DESIGN.gas_m3h === 850);
  ok('ресиверы 6 и 10 м³ (стр. 228)', Air.DESIGN.tank1 === 6 && Air.DESIGN.tank2 === 10);
  ok('магистраль КИП: объём 641 м труб DN80…20 (Navisworks) в пределах DN32…DN80', Air.DESIGN.pipeIA > 641 * Math.PI / 4 * 0.032 ** 2 && Air.DESIGN.pipeIA < 641 * Math.PI / 4 * 0.081 ** 2);
  const t = Turbine.create();
  ok('пар на турбину — PFD, поток 111', t.get('tag:PT-11501') === PFD['111'].p && t.get('tag:TE-11501') === PFD['111'].t, t.get('tag:PT-11501') + ' МПа, ' + t.get('tag:TE-11501') + ' °C');
  ok('отбор турбины 0,8 МПа изб. (стр. 209: 0,9 абс.)', near(t.get('tag:PT-11503'), 0.8, 0.001));
  const w = Water.solve(Heat.solve(m), m), q = ['81', '83', '85', '87'].reduce((s, k) => s + PFD[k].m3, 0);
  ok('оборотная вода 113 — PFD, потоки 81…87', near(w.circAcid_m3_h, q, 1), w.circAcid_m3_h + ' м³/ч');
}

/* ------------------------------------------------ 4. приборы и данные PFD */
{
  const line = Comb.create(); line.step(60);
  ok('TE-11214 — выход экономайзера 3A (P&ID 112), PFD поток 16', Math.abs(line.get('tag:TE-11214') - PFD['16'].g[8]) < 0.5, line.get('tag:TE-11214').toFixed(1) + ' °C');
  ok('PFD: поток 69 = 68 − 70', near(PFD['69'].th, PFD['68'].th - PFD['70'].th, 0.01), PFD['69'].th + ' т/ч');
  const bad = Object.keys(g).filter((k) => g[k].T !== PFD[k].g[8] || g[k].p !== PFD[k].g[7]);
  ok('balance.json: температуры и давления потоков 1–24 как в PFD', bad.length === 0, bad.join(', ') || 'расхождений нет');
}

/* ------------------------------------------------ 5. отделение 111: приводы, насосы, пар */
{
  const M = require('./motors.js').RATED, P = require('./process.js');
  // чертежи поставщиков docs_pdf/G111-* и кабельный журнал 3147-5D100.2-11
  const KW = { 'AG-11101A': 30, 'AG-11102': 22, 'AG-11103': 22, 'PP-11101A': 22, 'PP-11102A': 22, 'PP-11103A': 30, 'PP-11104A': 15,
    'PP-11105A': 11, 'PP-11106A': 22, 'PP-11107': 7.5, 'PP-11108A': 22, 'PP-11109A': 15, 'BO-11101': 55, 'CV-12101A': 11 };
  const badKw = Object.keys(KW).filter((t) => M[t].kw !== KW[t]);
  ok('мощности двигателей 111 — чертежи поставщиков и кабельный журнал', badKw.length === 0, badKw.join(', ') || 'расхождений нет');
  // регламент, стр. 180–190: подача, м³/ч, и напор, м
  const QH = { 'PP-11101A': [20, 40], 'PP-11102A': [30, 35], 'PP-11103A': [80, 30], 'PP-11104A': [30, 25], 'PP-11105A': [30, 40],
    'PP-11106A': [140, 30], 'PP-11107': [40, 25], 'PP-11108A': [60, 30], 'PP-11109A': [25, 30] };
  const badQ = Object.keys(QH).filter((t) => M[t].q !== QH[t][0] || M[t].h !== QH[t][1]);
  ok('подача и напор насосов 111 — регламент', badQ.length === 0, badQ.join(', ') || 'расхождений нет');
  const badI = Object.keys(M).filter((t) => M[t].kw > 5 && !near(M[t].amps / (M[t].kw * 1000 / (Math.sqrt(3) * 380 * 0.86 * 0.92)), 1, 0.08));
  ok('номинальные токи — по мощности, 380 В', badI.length === 0, badI.join(', ') || 'в пределах 8 %');
  const over = Object.keys(QH).filter((t) => P.pumpPower({}, M[t].q, P.pumpDpFromHead(M[t].h, M[t].rho)) > M[t].kw);
  ok('паспортный режим каждого насоса — в пределах двигателя', over.length === 0, over.join(', ') || 'да');

  global.self = global;
  for (const [n, f] of [['TwinMelt', 'melt'], ['TwinThermal', 'thermal'], ['TwinPhysics', 'physics'], ['TwinPid', 'pid'], ['TwinLimits', 'limits'], ['TwinTracing', 'tracing'], ['TwinMotors', 'motors'], ['TwinProcess', 'process']]) global[n] = require('./' + f + '.js');
  const S = require('../scheme/sim.js').create();
  for (let i = 0; i < 2000; i++) S.step(0.25);
  // паспорта приборов и клапанов 3147-5N111-03: норма
  for (const [tag, key, want, tol] of [['FT-11101, м³/ч', 'steam:inM3', 2300, 25], ['FT-11103, м³/ч', 'flow:circ', 120, 0.5],
    ['PT-11101, МПа', 'pSulfur:PT-11101', 0.61, 0.005], ['PT-11102, МПа', 'pSulfur:PT-11102', 0.70, 0.005], ['PT-11103, МПа', 'pSulfur:PT-11103', 0.61, 0.005],
    ['PT-11105, МПа', 'p05:', 0.5, 0.01], ['PV-11105, т/ч', 'steam:trace', 1.932, 0.03], ['LV-11106, м³/ч', 'flow:makeup', 8, 0.2], ['HV-11101, м³/ч', 'flow:tower', 10, 0.2]]) {
    const v = S.get(key);
    ok(tag + ' — паспорт', near(v, want, tol), v == null ? 'нет' : v.toFixed(3) + ' против ' + want);
  }
  // LV-11106 — вода башни, а не отбор из бака серы
  S.setMode('LV-11106', 'M'); S.setOp('LV-11106', 0);
  const l1 = S.state.levels['LT-11101'], l6 = S.state.levels['LT-11106'];
  for (let i = 0; i < 60; i++) S.step(0.25);
  ok('закрыли LV-11106 — падает уровень башни, бак TK-11102 стоит', S.state.levels['LT-11106'] < l6 - 50 && Math.abs(S.state.levels['LT-11101'] - l1) < 15,
    'башня ' + l6.toFixed(0) + ' → ' + S.state.levels['LT-11106'].toFixed(0) + ' мм');
}

console.log('');
/* ------------------------------------------------ барабан котла и блокировки турбины */
{
  const Dr = require('./drum.js').DESIGN, Sg = require('./ilk-signals.js'), DCS = require('./dcs-signals.data.js').signals;
  ok('барабан EX-11201 — Ø1,96 × 9,55 м (3147-5R114-14)', Dr.D_m === 1.96 && Dr.L_m === 9.55);
  const De = require('./drum.js').DEAER;
  ok('бак деаэратора — Ø2,2 × 10 м (HD25LD003-40), 100 т/ч (регламент, стр. 207)', De.D_m === 2.2 && De.L_m === 10 && De.cap_t_h === 100);
  ok('уровень деаэратора 800 мм — в норме регламента 30–75 % шкалы 0…1600 мм', De.sp >= 480 && De.sp <= 1200 && DCS['LT-114.151A,B'].range[1] === De.hi);
  ok('PP-114.101A/B — 115 м³/ч (регламент, стр. 208)', Dr.pump_m3h === 115);
  // IAPWS-IF97: насыщение 6,7 МПа абс. — v′ = 0,001341 м³/кг; вода 135 °C — 0,001075 м³/кг
  ok('плотность воды в барабане и на питании — IAPWS-IF97', near(Dr.rho_drum, 1 / 0.001341, 2) && near(Dr.rho_feed, 1 / 0.001075, 2));
  // руководство турбины 0-1004-586C-0000-00, ч. 1; воздуходувки B3300, п. 1.2.4
  ok('турбина: защита по прибору 3390 об/мин', Sg.OVERSPEED_RPM === 3390);
  ok('турбина: смазка 0,08…0,12 МПа, главный насос 1,2 МПа, конденсатосборник 600 мм, бак 300 мм', near(Sg.TURBINE.pLubeKpa, 100, 20)
    && Sg.TURBINE.pMainOilKpa === 1200 && Sg.TURBINE.hotwellMm === 600 && Sg.TURBINE.oilTankMm === 300);
  ok('турбина: выхлоп 0,008 МПа абс., 42 °C; отбор 233 °C', Turbine.DESIGN.pCond === 0.008 && Turbine.DESIGN.tCond === 42 && Turbine.DESIGN.tExtr === 233);
  ok('подшипники турбины: 65/70 и 85/100 °C — DCS и руководство совпадают', DCS.TIE4101.H === 65 && DCS.TIE4101.HH === 70 && DCS.TIE4201.H === 85 && DCS.TIE4201.HH === 100);
  ok('воздуходувка: подача масла 0,25 МПа', Sg.BLOWER.pOil === 0.25);
  ok('реле турбины по таблице DCS: отбор 0,58/1,23 МПа, вакуум −79/−55 кПа', DCS['PS1201-A'].L === 0.58 && DCS['PS1201-B'].H === 1.23
    && DCS['PS1200-A'].H === -79 && DCS['PS1200-B~D'].HH === -55);
}

/* ------------------------------------------------ бассейны воды 131, 133, 134 */
{
  const W = require('./basins.js'), DCS = require('./dcs-signals.data.js').signals;
  ok('резервуар исходной воды 131: 10 × 20 м, 600 м³ (3147-5S131-03)', W.DESIGN[131].area === 200 && W.DESIGN[131].spill === 3000);
  ok('бассейны 133 и 134: 22,0 × 16,2 и 27,4 × 16,2 м (3147-4S133/134-03)', near(W.DESIGN[133].area, 356.4, 0.1) && near(W.DESIGN[134].area, 443.9, 0.1));
  // отметки 3147-5S133/134-08: дно −0,500, нормальный уровень +1,800, перелив +1,900
  ok('бассейны 133 и 134: по шкале от −0,900 нормальный уровень 2700 мм, перелив 2800 мм = уставка H', [133, 134].every((c) => W.DESIGN[c].start === 2700
    && W.DESIGN[c].spill === 2800 && DCS['LT-' + c + '01'].H === 2800));
  ok('подпитка 200 / 72 / 72 м³/ч, производственная вода 144 м³/ч (регламент, табл. 8.1)', W.DESIGN[131].makeup === 200
    && W.DESIGN[133].makeup === 72 && W.DESIGN[134].makeup === 72 && W.PRODUCTION === 144);
  ok('насосы 133 и 134: 1800 и 2500 м³/ч, 50 м; фильтры 2 × 90 и 2 × 125 м³/ч (регламент, стр. 224–225)', W.HEAD === 50 && W.DESIGN[133].q === 1800
    && W.DESIGN[134].q === 2500 && W.DESIGN[133].filter === 180 && W.DESIGN[134].filter === 250);
  ok('вода после градирен 28 °C (3147-5S133/134-09)', W.T_COLD === 28);
  ok('расход 134 — в пределах конденсатора 3800–5600 м³/ч (регламент, стр. 210)', 2 * W.DESIGN[134].q >= 3800 && 2 * W.DESIGN[134].q <= 5600);
  // насыщение воды, NIST: 28 °C — 3,783 кПа; 42 °C — 8,210; 60 °C — 19,95
  const ps = require('./turbine.js').psat;
  ok('давление насыщения — NIST', near(ps(28) * 1000, 3.783, 0.05) && near(ps(42) * 1000, 8.21, 0.1) && near(ps(60) * 1000, 19.95, 0.2));
  ok('уставка закрытия 2900 мм — как в таблице DCS (LT-13301, LT-13401)', DCS['LT-13301'].HH === 2900 && DCS['LT-13401'].HH === 2900);
}

if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Константы двойника сходятся с первоисточниками.');
