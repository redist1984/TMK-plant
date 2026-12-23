'use strict';
/*
 * Проверка графа процесса против проектных чисел.
 *
 * Граф читается из PFD, а не рисуется вручную, поэтому доверять ему нельзя
 * «на слово»: здесь проверяется, что из этих рёбер получается физически
 * замкнутая система. Если кто-то правит поправку PATCH или PFD и топология
 * поплыла — материальный баланс узла перестанет сходиться, и тест упадёт.
 */

global.window = global.window || {};
require('../pfd/pfd-data.js');
const G = require('./graph.js');
const T = require('./heatcap.js');
const B = require('./balance.json');

const pfd = window.TMK_PFD;
const g = G.build(pfd);
const checks = [];
const ok = (cond, text) => checks.push({ ok: !!cond, s: (cond ? 'OK   ' : 'ПЛОХО') + ' ' + text });

// 1. состав графа
ok(g.streams.size === 78, `потоков в графе: ${g.streams.size} (PFD: 78)`);
ok(g.nodes.size >= 30, `узлов в графе: ${g.nodes.size}`);

// 2. у каждого потока есть хотя бы один конец, кроме явно «висящих»
const KNOWN_ISOLATED = ['55', '75', '104'];
const isolated = [...g.streams.values()].filter((s) => s.external === 'isolated')
  .map((s) => s.id).sort((a, b) => a - b);
ok(JSON.stringify(isolated) === JSON.stringify(KNOWN_ISOLATED),
  `потоки без аппаратов на концах — только известные: ${isolated.join(', ')}`);

// 3. материальный баланс каждого узла по проектным числам (т/ч)
const SINKS = new Set(['SK-11301']);          // труба — граница системы
const PLACEHOLDERS = new Set(['PP-11301', 'PP-11302', 'PP-11303', 'PP-11304', 'PP-11401']);
let worst = { tag: '', rel: 0 };
const bad = [];
for (const tag of g.nodes.keys()) {
  if (SINKS.has(tag) || PLACEHOLDERS.has(tag)) continue;
  const b = G.nodeBalance(g, tag);
  const rel = b.in ? Math.abs(b.diff) / b.in * 100 : 0;
  if (rel > worst.rel) worst = { tag, rel };
  if (rel > 0.5 || b.missing.length) bad.push(`${tag} ${rel.toFixed(2)} %`);
}
ok(!bad.length, `баланс по массе сходится во всех узлах ≤ 0,5 %, худший ${worst.tag} ${worst.rel.toFixed(2)} %`
  + (bad.length ? ' — не сходится: ' + bad.join(', ') : ''));

// 4. поправка PATCH не «подогнана»: каждый её тройник замыкается точнее 0,1 %
for (const j of G.PATCH.junctions) {
  const b = G.nodeBalance(g, j.tag);
  const rel = Math.abs(b.diff) / b.in * 100;
  ok(rel < 0.1, `тройник ${j.tag} сходится по массе: ${b.in.toFixed(2)} → ${b.out.toFixed(2)} т/ч (${rel.toFixed(3)} %)`);
}

// 5. сера как элемент: печь → конверсия → абсорбция → труба (кмоль S/ч)
const sKmol = (st) => (st.design.gas.SO2 + st.design.gas.SO3) / G.NM3_KMOL;
const sIn = g.streams.get('50').design.mass_t_h * 1000 / 32.06;
const sBurner = sKmol(g.streams.get('5'));
ok(Math.abs(sBurner - sIn) / sIn < 0.005,
  `сера из потока 50 попала в газ печи: ${sIn.toFixed(1)} → ${sBurner.toFixed(1)} кмоль/ч`);
// кислота: рост массы в башнях 1-й и 2-й абсорбции = поглощённый SO3
const dm = (inId, outId) => g.streams.get(outId).design.mass_t_h - g.streams.get(inId).design.mass_t_h;
const so3Abs1 = (g.streams.get('16').design.gas.SO3 - g.streams.get('17').design.gas.SO3) / G.NM3_KMOL * 80.056 / 1000;
const so3Abs2 = (g.streams.get('22').design.gas.SO3 - g.streams.get('23').design.gas.SO3) / G.NM3_KMOL * 80.056 / 1000;
ok(Math.abs(dm('60', '61') - so3Abs1) / so3Abs1 < 0.02,
  `1-я абсорбция: кислота прибавила ${dm('60', '61').toFixed(2)} т/ч, газ потерял SO3 ${so3Abs1.toFixed(2)} т/ч`);
ok(Math.abs(dm('66', '67') - so3Abs2) / so3Abs2 < 0.1,
  `2-я абсорбция: кислота прибавила ${dm('66', '67').toFixed(2)} т/ч, газ потерял SO3 ${so3Abs2.toFixed(2)} т/ч`);
// сушка: влага воздуха целиком уходит в кислоту
const h2oDry = (g.streams.get('2').design.gas.H2O - g.streams.get('3').design.gas.H2O) / G.NM3_KMOL * 18.015 / 1000;
ok(Math.abs(dm('52', '53') - h2oDry) / h2oDry < 0.02,
  `сушка: кислота прибавила ${dm('52', '53').toFixed(2)} т/ч, воздух потерял влагу ${h2oDry.toFixed(2)} т/ч`);

// 6. энергия на смешении J-9: горячий обвод + охлаждённый газ → вход 1-й ступени
const kmol = (st) => T.composition({
  N2: st.design.gas.N2, O2: st.design.gas.O2, SO2: st.design.gas.SO2, SO3: st.design.gas.SO3, H2O: st.design.gas.H2O,
});
const sum = (a, b) => { const o = {}; for (const k of Object.keys(a)) o[k] = a[k] + b[k]; return o; };
const s7 = g.streams.get('7'), s8 = g.streams.get('8'), s9 = g.streams.get('9');
const H7 = T.mixH(kmol(s7), s7.design.T + 273.15);
const H8 = T.mixH(kmol(s8), s8.design.T + 273.15);
const Tmix = T.TfromH(sum(kmol(s7), kmol(s8)), H7 + H8) - 273.15;
ok(Math.abs(Tmix - s9.design.T) < 8,
  `смешение с обводом даёт ${Tmix.toFixed(0)} °C на входе 1-й ступени (проект ${s9.design.T} °C)`);

// 7. два источника проекта не спорят: PFD и balance.json
let diff = 0, cmp = 0;
for (const [id, v] of Object.entries(B.gas_streams)) {
  const st = g.streams.get(String(id));
  if (!st || !st.design.gas) continue;
  for (const k of ['SO2', 'SO3', 'O2', 'N2']) {
    cmp++;
    if (v[k] != null && Math.abs(v[k] - st.design.gas[k]) > 1) diff++;
  }
}
ok(cmp > 80 && diff === 0, `PFD и balance.json совпадают по газу: сравнено ${cmp} значений, расхождений ${diff}`);

// вывод
for (const c of checks) console.log(c.s);
const failed = checks.filter((c) => !c.ok);
console.log('');
if (failed.length) {
  console.error(`Граф процесса: провалено ${failed.length} из ${checks.length}`);
  process.exit(1);
}
console.log('Граф процесса сходится с проектным балансом.');
