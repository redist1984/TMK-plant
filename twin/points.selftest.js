'use strict';
/*
 * Проверки привязки приборов DCS к модели линии (twin/points.js).
 * Смысл: в проектной точке каждый прибор, который смотрит на поток PFD,
 * показывает то же, что стоит в PFD WZ-POT-262 на этом потоке, — с допуском
 * модели, а не «похоже на правду». Прибор без источника обязан показывать «—».
 */
const fs = require('fs'), vm = require('vm'), path = require('path');
const Live = require('../process/live.js');
const P = require('./points.js');

let failed = 0;
const ok = (c, n) => { if (!c) failed++; console.log((c ? 'OK   ' : 'FAIL ') + n); };

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'pfd', 'pfd-data.js'), 'utf8'), ctx);
const live = Live.create(ctx.window.TMK_PFD);
live.step(1);
const pts = P.create(live);
const D = (id) => live.graph.streams.get(String(id)).design;

// 1. Каждый тег из POINTS есть в таблице DCS или в перечне КИП (kip-data.js)
{
  const list = require('./dcs-signals.data.js').signals;
  const kip = fs.readFileSync(path.join(__dirname, '..', 'kip-data.js'), 'utf8');
  const known = (t) => list[t] || Object.keys(list).some((k) => k.indexOf(t + '-') === 0) ||
    kip.indexOf('"' + t + '"') >= 0;
  const miss = Object.keys(P.POINTS).filter((t) => !known(t));
  ok(miss.length === 0, 'все приборы есть в таблице DCS или перечне КИП' + (miss.length ? ': нет ' + miss.join(', ') : ''));
}

// 2. Проектная точка: прибор = PFD на своём потоке
{
  const TOL = { T: (d) => Math.max(20, Math.abs(d) * 0.02), p: (d) => Math.max(0.5, Math.abs(d) * 0.03),
    m3: (d) => Math.abs(d) * 0.03, wt: () => 0.3, nm3: (d) => Math.abs(d) * 0.01,
    t_h: (d) => Math.max(0.5, Math.abs(d) * 0.02), pm: () => 0.005 };
  const bad = [];
  let n = 0;
  for (const [tag, p] of Object.entries(P.POINTS)) {
    if (!Array.isArray(p)) continue;
    const [id, q] = p;
    const d = D(id);
    let want = null;
    if (q === 'T') want = d.T;
    if (q === 'p') want = d.p;
    if (q === 'wt') want = d.wt;
    if (q === 'nm3') want = d.gas ? d.gas.wet : null;
    if (q === 'm3') want = d.mass_t_h != null && d.rho ? d.mass_t_h * 1000 / d.rho : null;
    if (q === 't_h') want = d.mass_t_h;
    if (q === 'pm') want = d.p_mpa;          // вода и пар котла, МПа (лист 3)
    if (want == null || !TOL[q]) continue;
    const r = pts.read(tag.replace('A/B', 'A'));
    n++;
    if (r.v == null || Math.abs(r.v - want) > TOL[q](want)) bad.push(`${tag} ${r.v == null ? '—' : r.v.toFixed(1)} ≠ ${want} (поток ${id})`);
  }
  ok(n >= 89 && bad.length === 0, `приборы на потоках PFD в проектной точке: ${n} шт.` + (bad.length ? '; расхождения: ' + bad.join('; ') : ''));
}

// 3. Приборы без источника — пусто, с причиной
{
  const none = Object.keys(P.POINTS).filter((t) => P.POINTS[t].none);
  const bad = none.filter((t) => { const r = pts.read(t); return r.v != null || !r.why; });
  ok(none.length > 10 && bad.length === 0, `без источника — «нет данных» с причиной: ${none.length} шт.`);
  const r = pts.read('XX-99999');
  ok(r.v == null && r.src === 'none', 'чужой тег — «нет данных», а не ноль');
}

// 4. Пара датчиков A/B читается по любому тегу
ok(pts.get('TE-11223A') === pts.get('TE-11223B') && pts.get('TE-11223A') != null, 'TE-11223A и TE-11223B — одна точка (вход 1-го слоя)');

// 5. Анализатор на трубе: SO₂ ниже нормы выброса и согласован с составом потока 24
{
  const so2 = pts.get('AIA-11304-SO2');
  const c = live.stream(24).comp, nm3 = live.stream(24).nm3;
  const want = (c.SO2 / 22.414) * 64.058 * 1e6 / nm3;
  ok(Math.abs(so2 - want) < 1e-6 && so2 < 300, `SO₂ на трубе ${so2.toFixed(0)} мг/нм³ (норма < 300)`);
}

// 6. Уровни: VE-11301 — горизонтальный цилиндр Ø3000
{
  ok(Math.abs(P.hcylLevel(0.5, 3000) - 1500) < 1, 'половина объёма горизонтального цилиндра — половина диаметра');
  ok(P.hcylLevel(0.1, 3000) > 300 && P.hcylLevel(0.1, 3000) < 500, '10 % объёма — низ цилиндра, ≈ 0,13·D');
  const lv = pts.get('LT-11301');
  ok(lv > 0 && lv < 3000, `уровень VE-11301 ${lv.toFixed(0)} мм в пределах диаметра`);
}

// 7. Сторожевой pH
{
  const p0 = P.create(live, { leak: () => false }).get('PHT-11301');
  const p1 = P.create(live, { leak: (c) => c === 'EX-11301' });
  ok(p0 === 7 && p1.get('PHT-11301') < 4 && p1.get('PHT-11302') === 7, 'pH: норма 7, кислая вода только за холодильником с течью');
}

console.log(failed ? '\nЕсть расхождения: ' + failed : '\nПриборы сходятся с PFD.');
process.exitCode = failed ? 1 : 0;
