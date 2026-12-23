'use strict';
/* Бассейны воды 131, 133, 134 (twin/basins.js): баланс, местная автоматика подпитки, перелив. */
const B = require('./basins.js'), D = require('./interlocks.data.js');
const Water = require('./water.js'), Heat = require('./heat.js'), Model = require('./model.js');
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
const near = (a, b, t) => Math.abs(a - b) <= t;
const run = (b, h, dt) => { for (let i = 0; i < h * 3600 / dt; i++) b.step(dt); };

for (const code of ['131', '133', '134']) {
  const d = B.DESIGN[code], it = D.items.find((x) => x.id === 'I-' + code + '01');
  ok(code + ': уставки автоматики — как в логической схеме', it.causes[0].cond.value === d.open && it.causes[1].cond.value === d.close, d.open + ' / ' + d.close + ' мм');
  const b = B.create(code), l0 = b.get('level:' + d.level);
  run(b, 1, 60);
  ok(code + ': клапан закрыт — уровень падает на расход / зеркало', near(l0 - b.get('level:' + d.level), b.use() / d.area * 1000, 1.5), (l0 - b.get('level:' + d.level)) + ' мм/ч');
  const x = B.create(code, { level: 505 }), y = B.create(code, { level: 505 });
  run(x, 1, 60);
  ok(code + ': ниже 500 мм клапан открылся, расход ' + d.makeup + ' м³/ч', x.get('tag:' + d.valve) === 100 && x.get('tag:' + d.flow) === d.makeup);
  run(y, 1, 1);
  ok(code + ': шаг 60 с и 1 с расходятся не больше чем на шаг', near(x.get('level:' + d.level), y.get('level:' + d.level), 20));
  ok(code + ': подпитки хватает на расход', d.makeup > b.use(), d.makeup + ' > ' + b.use().toFixed(1) + ' м³/ч');
  run(x, 120, 60);
  ok(code + ': закрыться по верхней уставке не может — перелив', x.get('level:' + d.level) === d.spill && x.spilling() && x.get('tag:' + d.valve) === 100);
  const s = B.create(code); s.setLoad(0); run(s, 5, 60);
  ok(code + ': завод стоит — уровень стоит', s.get('level:' + d.level) === d.start);
  ok(code + ': чужой прибор — нет данных', b.get('tag:TE-11301') === null);
}
const m = Model.solve({}), w = Water.solve(Heat.solve(m), m);
// оборотная вода: два насоса — норма, один — мало, ни одного — нет
for (const [code, q, f] of [['133', 3600, 180], ['134', 5000, 250]]) {
  const d = B.DESIGN[code], b = B.create(code), g = (t) => b.get('tag:' + t.replace('xx', code));
  ok(code + ': два насоса — ' + q + ' м³/ч, фильтры ' + f, g('FT-xx02') === q && g('FT-xx03') === f && !b.isRunning(d.pumps[2]));
  ok(code + ': подача 28 °C, обратная не выше 36 °C (регламент, п. 4.2.10)', g('TE-xx01') === 28 && g('TE-xx02') > 33 && g('TE-xx02') <= 36, g('TE-xx02').toFixed(1) + ' °C');
  ok(code + ': тепло сходится — Q·cp·ΔT', near(q * 4.186 * (g('TE-xx02') - 28) / 3600, B.DUTY[code], 0.01), B.DUTY[code].toFixed(1) + ' МВт');
  ok(code + ': давление подачи около 0,5 МПа (регламент, табл. 8.1), обратной — столб до градирни', near(g('PT-xx02'), 0.5, 0.03) && near(g('PT-xx03'), 0.095, 0.005), g('PT-xx02').toFixed(2) + ' / ' + g('PT-xx03').toFixed(2));
  const hot = g('TE-xx02');
  b.setRunning(d.pumps[0], false);
  ok(code + ': один насос — вода горячее, давление ниже 0,25 МПа', g('TE-xx02') > hot && g('PT-xx02') < 0.25, g('TE-xx02').toFixed(1) + ' °C, ' + g('PT-xx02').toFixed(2) + ' МПа');
  b.setRunning(d.pumps[2], true);
  ok(code + ': пустили резерв — снова норма', g('TE-xx02') === hot && g('FT-xx02') === q);
  d.pumps.forEach((t) => b.setRunning(t, false));
  ok(code + ': насосы стоят — нет расхода и испарения', g('FT-xx02') === 0 && b.use() === 0);
  ok(code + ': чужой насос — null', b.isRunning('PP-11101A') === null);
}
{ // конденсатор турбины держит вода 134
  const T = require('./turbine.js').create(), b = B.create('134');
  const cool = () => T.setCooling(b.loop());
  cool();
  ok('вода 134 в норме — конденсатор по паспорту: 42 °C, 8 кПа', near(T.get('t:cond'), 42, 0.1) && near(T.get('p:cond') * 1000, 8, 0.3));
  b.setRunning('PP-13401A', false); cool();
  ok('один насос 134 — вакуум хуже, но останова нет', T.get('p:cond') * 1000 > 10 && T.get('p:cond') * 1000 < 20, (T.get('p:cond') * 1000).toFixed(1) + ' кПа');
  b.setRunning('PP-13401B', false); cool();
  ok('насосы 134 стоят — вакуума нет', T.get('p:cond') > 0.1);
}
ok('испарение 134 — от тепла конденсатора twin/water.js', near(B.create('134').use(), B.evap(w.condDutyMw), 0.5), w.condDutyMw + ' МВт');
ok('полезный объём 131 — 600 м³', B.DESIGN[131].area * B.DESIGN[131].spill / 1000 === 600);

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nБассейны: баланс сходится, подпитка по логическим схемам');
