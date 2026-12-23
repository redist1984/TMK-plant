'use strict';
/* Компрессорная 136 (twin/air.js): баланс воздуха, цикл нагрузки, запас ресиверов. */
const Air = require('./air.js');
const D = Air.DESIGN;
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
const near = (a, b, t) => Math.abs(a - b) <= t;

const a = Air.create();
ok('один рабочий, второй резервный', a.isRunning('CO-13601A') && !a.isRunning('CO-13601B'));
ok('чужой агрегат и чужой прибор — нет данных', a.isRunning('PP-13401A') === null && a.get('tag:PT-13401') === null);
ok('одного компрессора хватает на 15 Нм³/мин', D.q > D.useTech + D.useInstr, (D.q / 60).toFixed(1) + ' Нм³/мин');
ok('мощность под нагрузкой ниже двигателя 90 кВт и около тока испытаний', near(a.get('n:power') * 1000, 87, 5), (a.get('n:power') * 1000).toFixed(0) + ' кВт');

let lo = 9, hi = 0, off = 0;
for (let i = 0; i < 4 * 3600; i += 5) {
  a.step(5);
  const p = a.get('tag:PT-13601');
  lo = Math.min(lo, p); hi = Math.max(hi, p);
  if (a.get('f:air') === 0) off++;
}
ok('давление ходит между уставками контроллера 0,65 и 0,80 МПа', lo > 0.62 && hi < 0.82 && hi > 0.79, lo.toFixed(3) + '…' + hi.toFixed(3));
ok('холостой ход бывает, но редко: запас машины 6 %', off > 0 && off < 0.15 * 4 * 720, off * 5 + ' с из 4 ч');
ok('приборный воздух после осушителя ниже на 0,03 МПа', near(a.get('tag:PT-13601') - a.get('tag:PT-13602'), 0.03, 0.002));

const b = Air.create(), c = Air.create();
const nm3 = () => (b.get('tag:PT-13601') * D.v1 + b.get('tag:PT-13602') * D.v2) / D.p0;
const n0 = nm3(); b.setRunning('CO-13601A', false); b.step(60);
ok('компрессор стоит: из ресиверов уходит ровно расход, 15 Нм³ за минуту', near(n0 - nm3(), 15, 0.01), (n0 - nm3()).toFixed(2));
let t = 60; while (b.get('tag:PT-13602') > 0.4 && t < 7200) { b.step(5); t += 5; }
ok('приборный воздух падает до 0,4 МПа за минуты, а не за час', t > 60 && t < 600, (t / 60).toFixed(1) + ' мин');
const e = Air.create(); e.setRunning('CO-13601A', false);
let z = 0; while (e.get('tag:PT-13602') > 0 && z < 7200) { e.step(5); z += 5; }
ok('ресиверы вместе с магистралью: воздуха на 8–9 минут, регламент обещает час', z > 460 && z < 560, (z / 60).toFixed(1) + ' мин');
b.setRunning('CO-13601B', true); b.step(1800);
ok('пустили резервный — давление растёт, но медленно: запас машины около 1 Нм³/мин', b.get('tag:PT-13602') > 0.5, b.get('tag:PT-13602').toFixed(2));
for (let i = 0; i < 600; i++) c.step(1);
const d = Air.create(); d.step(600);
ok('шаг не влияет на расчёт', near(c.get('tag:PT-13601'), d.get('tag:PT-13601'), 0.002));

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nКомпрессорная 136: сходится');
