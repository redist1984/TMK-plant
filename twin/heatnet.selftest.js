'use strict';
/*
 * Проверка тепловой сети 112/114 (twin/heatnet.js) вместе с линией (process/live.js):
 *   1. проектный режим повторяет PFD WZ-POT-262: температуры, расходы и давления газа, воды и пара;
 *   2. энергия сходится при любой нагрузке, а не только в проектной точке;
 *   3. отклик идёт в физически верную сторону; регуляторы держат входы слоёв, пока хватает клапана.
 */
global.window = global.window || {};
require('../pfd/pfd-data.js');
const G = require('./graph.js'), Live = require('../process/live.js'), Net = require('./heatnet.js'), Model = require('./model.js');
const Cap = require('./heatcap.js'), Heat = require('./heat.js');

let bad = 0;
const ok = (c, m, x) => { console.log((c ? 'OK   ' : 'ПЛОХО') + ' ' + m + (x != null ? ' — ' + x : '')); if (!c) bad++; };
const f = (v, d) => (v == null ? '—' : v.toFixed(d == null ? 1 : d));
const graph = G.build(window.TMK_PFD), D = (id) => graph.streams.get(String(id)).design;
const run = (fn, h) => { const l = Live.create(window.TMK_PFD); if (fn) fn(l); l.step((h || 6) * 3600); return l; };
const load = (k, air) => (l) => { l.feed.state.demand_t_h = 20.48 * k; l.ctl.air_excess = air || 1; };

const P = run(null), L7 = run(load(0.7), 48), S7 = run(load(0.7, 0.7)), HI = run(load(1.05)), A12 = run(load(1, 1.2));

// 1. проектный режим
const T_IDS = [3, 4, 8, 9, 11, 13, 15, 16, 17, 18, 19, 21, 22, 23, 24, 102, 103, 105, 106, 107, 108, 109, 110, 111, 116, 117];
const offT = T_IDS.map((id) => [id, P.stream(id).T - D(id).T]).filter((x) => !(Math.abs(x[1]) <= 0.6));
ok(offT.length === 0, 'проектный режим: ' + T_IDS.length + ' температур PFD в пределах 0,6 °C', offT.map((x) => x[0] + ': ' + f(x[1])).join(', ') || null);
const M_IDS = [73, 101, 102, 103, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117];
const offM = M_IDS.map((id) => [id, P.stream(id).mass / D(id).mass_t_h - 1]).filter((x) => !(Math.abs(x[1]) <= 0.01));
ok(offM.length === 0, 'проектный режим: ' + M_IDS.length + ' расходов воды и пара PFD в пределах 1 %', offM.map((x) => x[0] + ': ' + f(x[1] * 100)).join(', ') || null);
const PM = [103, 105, 106, 107, 108, 109, 110, 111, 116, 117];
ok(PM.every((id) => Math.abs(P.stream(id).pm - D(id).p_mpa) < 0.005), 'проектный режим: давления воды и пара PFD');
ok(P.stream(104).mass === 0, 'проектный режим: впрыска нет (поток 104 = 0)');
const X = P.plant.net.exchangers;
ok(Object.keys(X).every((k) => X[k].k > 0.94 && X[k].k < 1.15) && Math.abs(P.plant.net.kBoil - 1) < 0.03,
  'баланс PFD: доля тепла газа, которую принимает вода, пар или холодный газ', Object.keys(X).map((k) => k + ' ' + f(X[k].k, 2)).join(', ') + ', котёл ' + f(P.plant.net.kBoil, 2));

// 2. энергия газа от печи до башен = тепло пара и холодного газа (с долями k из PFD — до 5 %)
function balance(l) {
  const S = l.plant.state, N = S.net, i = Net.input(S.gas, S.path), h = (c, t) => Cap.mixH(c, t + 273.15) / 3.6e6;
  const st = i.comp;
  const gas = h(st[0], i.t5) - h(st[0], N.T9) + h(st[1], i.out[0]) - h(st[1], N.T11) + h(st[2], i.out[1]) - h(st[2], N.T13)
    + h(st[3], i.out[2]) - h(st[3], N.T16) + h(st[4], i.out[3]) - h(st[4], N.T22) - (h(i.after1, N.T19) - h(i.after1, S.T17));
  const water = (N.steam * Net.hSteam(N.T111) + N.blow * Net.hWater(283) - (N.steam + N.blow) * Net.hWater(S.T103)) / 3600;
  return water / gas;
}
for (const [n, l] of [['100 %', P], ['70 %, воздух полный', L7], ['70 %, воздух 70 %', S7], ['105 %', HI], ['воздух 120 %', A12]]) {
  const b = balance(l);
  ok(Math.abs(b - 1) < 0.05, 'энергия сходится: ' + n, 'пар принял ' + f(b * 100) + ' % тепла газа');
}

// 3. отклик на нагрузку
const V = (l) => l.plant.state.net.valve, T = (l, id) => l.stream(id).T;
ok(T(L7, 8) < 360 && Math.abs(T(L7, 9) - T(P, 9)) < 1 && V(L7)['TV-11207'] > 2 * V(P)['TV-11207'],
  '70 % серы: газ после котла холоднее, вход 1-го слоя держит обвод TV-11207', f(T(L7, 8)) + ' °C, обвод ' + f(V(L7)['TV-11207'] * 100) + ' %');
ok(T(L7, 19) < 400 && V(L7)['TV-11211'] === 0.25, '70 % серы при полном воздухе: обвода EX-11203 не хватает, 4-й слой холоднее', f(T(L7, 19)) + ' °C');
ok([11, 13, 19].every((id) => Math.abs(T(S7, id) - D(id).T) < 1), '70 % серы и 70 % воздуха: входы слоёв удержаны');
const st = (l) => l.stream(111).mass / 85.1;
ok(st(L7) < st(S7) && st(S7) < 0.7 && st(HI) > 1.03, 'пар: лишний воздух уносит тепло', [L7, S7, HI].map((l) => f(st(l) * 100) + ' %').join(' / '));
ok(T(L7, 111) <= 450.6 && L7.stream(104).mass > 0, 'пар не выше 450 °C: избыток тепла снимает впрыск', f(L7.stream(104).mass, 2) + ' т/ч');
ok(L7.stream(109).pm < P.stream(109).pm && L7.stream(111).pm === 6.4, 'давление барабана ниже при меньшем паре, коллектор держит 6,4 МПа');
ok(L7.stream(116).mass < 7 && T(L7, 103) > 134.5, 'деаэратор берёт меньше пара, вода 135 °C');
ok(T(A12, 4) > 145, 'воздуха больше — выше сжатие и температура после воздуходувки', f(T(A12, 4)) + ' °C');

// 4. насосы
const NF = run((l) => { l.ctl.feedWater = false; }, 1), ND = run((l) => { l.ctl.deminWater = false; }, 1), NA = run((l) => { l.ctl.pumps['PP-11302'] = false; }, 1);
ok(NF.stream(103).mass === 0 && T(NF, 16) > 230 && T(NF, 108) == null, 'питательные насосы стоят: экономайзеры не снимают тепло', f(T(NF, 16)) + ' °C перед 1-й абсорбцией');
ok(ND.stream(101).mass === 0 && ND.stream(60).T > P.stream(60).T + 3, 'обессоленной воды нет: кислота на 1-ю абсорбцию горячее', f(ND.stream(60).T) + ' °C');
ok(T(NA, 17) > 150, 'нет орошения 1-й абсорбции: газ выходит горячим', f(T(NA, 17)) + ' °C');
const COLD = run((l) => { l.ctl.pumps['PP-11302'] = false; }, 3);
ok(COLD.stream(116).mass > 12 && COLD.stream(103).T < 135 + 0.1, 'кислота не греет обессоленную воду: пара на деаэратор нужно больше', f(COLD.stream(116).mass) + ' т/ч');

// 5. «Двойник» считает тот же режим сразу
const s7 = Net.steady(D, (tIn) => Model.solve({ load: 0.7, t_in: tIn }), 1);
ok(Math.abs(s7.steam / L7.stream(111).mass - 1) < 0.03 && s7.tIn.every((t, i) => Math.abs(t - T(L7, [9, 11, 13, 19][i])) < 5),
  'установившийся режим «Двойника» = «Схемы» через двое суток (кладка печи остыла)', f(s7.steam) + ' и ' + f(L7.stream(111).mass) + ' т/ч');
ok(Net.steady(D, () => ({ stopped: true }), 1) === null, 'печь стоит — сети нет');
ok(Math.abs(Heat.solve(Model.solve({}), { steam_t_h: 85.1 }).steam_t_h - 85.1) < 0.01, 'heat.js принимает пар сети');

console.log(bad ? '\nОШИБОК: ' + bad : '\nтепловая сеть: проектный режим по PFD, энергия сходится');
process.exit(bad ? 1 : 0);
