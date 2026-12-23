'use strict';
/* Пусковой котёл 135 (twin/startboiler.js): тепловой баланс, растопка, уровень, защиты. */
const B = require('./startboiler.js');
const D = B.DESIGN;
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
const near = (a, b, t) => Math.abs(a - b) <= t;

ok('насыщение при 1,25 МПа изб. — 194 °C, как на шильдике', near(B.tSat(1.25), 194, 1), B.tSat(1.25).toFixed(1));
ok('КПД из номинала правдоподобен для газового котла', B.ETA > 0.85 && B.ETA < 0.95, (B.ETA * 100).toFixed(1) + ' %');
ok('насос 12 м³/ч покрывает 10 т/ч пара', D.pump_m3h * 0.998 > D.steam_t_h);

const b = B.create(), g = (t) => b.get('tag:' + t);
b.step(3600);
ok('котёл стоит: газа и пара нет, давление ноль', g('FIT-13501') === 0 && g('FIT-13503') === 0 && g('PI-13502') === 0 && b.isRunning('XX-13501') === false);
ok('чужой тег и приборы без расчёта — нет данных', b.isRunning('PP-13401A') === null && g('TI-13501') === null && g('LIA-13503') === null);
b.setRunning('PP-13501A', true); b.setRunning('XX-13501', true);
b.step(100); ok('первые 105 с — продувка, газ закрыт', g('FIT-13501') === 0);
let t = 100; while (g('PI-13502') < 0.75 && t < 7200) { b.step(5); t += 5; }
ok('растопка с холодной воды — 20…40 мин', t > 1200 && t < 2400, (t / 60).toFixed(0) + ' мин');
b.step(3600);
let gas = 0, st = 0, lo = 0, hi = 0;
for (let i = 0; i < 1440; i++) { b.step(5); gas += g('FIT-13501') / 1440; st += g('FIT-13503') / 1440; lo = Math.min(lo, g('LIT-13501A')); hi = Math.max(hi, g('LIT-13501A')); }
// на полном расходе запаса у горелки нет: пока идёт холодная вода, давление проседает
ok('10 т/ч держатся, давление 0,7…0,8 МПа', near(g('PI-13502'), 0.75, 0.07) && near(st, 10, 0.3), g('PI-13502').toFixed(2) + ' МПа, ' + st.toFixed(1) + ' т/ч');
ok('тепло сходится: газ × КПД = тепло пара', near(gas * D.lhv / 3.6 * B.ETA, st / 3.6 * B.heatOf(0.8), 150), gas.toFixed(0) + ' м³/ч газа');
ok('газа не больше паспортных 850 м³/ч', gas <= 850);
ok('насос держит уровень между −40 и +40 мм', lo < -30 && lo > -50 && hi > 30 && hi < 50, lo + '…' + hi);

b.setRunning('PP-13501A', false);
t = 0; while (!b.tripped() && t < 3600) { b.step(5); t += 5; }
ok('без питательной воды горелка останавливается по уровню −50 мм', b.tripped() === 'уровень' && !b.isRunning('XX-13501') && g('LIT-13501A') <= -50, (t / 60).toFixed(1) + ' мин');
b.step(60); ok('после останова газ закрыт', g('FIT-13501') === 0);
b.setRunning('PP-13501B', true); b.step(1200); b.setRunning('XX-13501', true); b.step(1800);
ok('резервный насос и новый пуск — котёл снова даёт пар', b.isRunning('XX-13501') && g('FIT-13503') > 9);

const c = B.create({ hot: true }); c.setLoad(0); c.setRunning('XX-13501', true);
let max = 0; for (let i = 0; i < 1440; i++) { c.step(5); max = Math.max(max, c.get('tag:PI-13502')); }
ok('пар не берут — горелка включается и гаснет, до защит не доходит', max < 0.95 && !c.tripped() && !c.valveOpen(), max.toFixed(2) + ' МПа');
ok('расхождение документов: клапан 1,25 МПа открывается раньше сигнала 1,27 и блокировки 1,28', D.pValve < D.pAlarm && D.pAlarm < D.pTrip);

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nПусковой котёл 135: сходится');
