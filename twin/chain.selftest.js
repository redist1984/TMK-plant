'use strict';
/*
 * Проверка сквозной связи отделений (twin/chain.js): уставка конвейеров меняет
 * плавление, склад серы, печь, склад кислоты и турбину; отгрузка кислоты — только
 * при работающих насосах; склад гасит разницу прихода и расхода.
 */
const fs = require('fs');
const path = require('path');
global.window = global; global.self = global;
const ROOT = path.join(__dirname, '..');
for (const f of ['heatcap', 'converter', 'model', 'tank', 'vessels', 'melt', 'thermal', 'physics', 'pid', 'limits', 'tracing', 'journal', 'motors', 'process']) {
  const p = path.join(ROOT, 'twin', f + '.js');
  const m = /else (?:self|root)\.(\w+) =/.exec(fs.readFileSync(p, 'utf8'));
  const mod = require(p);
  if (m) global[m[1]] = mod;
}
require(path.join(ROOT, 'pfd', 'pfd-data.js'));
const Sim = require(path.join(ROOT, 'scheme', 'sim.js'));
const Combustion = require('./combustion.js');
const Storage = require('./storage.js');
const Acid = require('./acidstore.js');
const Turbine = require('./turbine.js');
const Chain = require('./chain.js');

let bad = 0;
const ok = (n, c, e) => { console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e ? ' — ' + e : '')); if (!c) bad++; };
const f1 = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toString());

function plant() {
  const base = Sim.create();
  const line = Combustion.create();
  const storage = Storage.create();
  const acid = Acid.create();
  const turbine = Turbine.create();
  const off = {};
  // резервные B стоят, как в обёртке withReserve на «Схемах»
  const run = (t) => {
    if (t in off) return !off[t];
    if (/^PP-111/.test(t)) return base.isRunning(t);
    if (/^PP-122/.test(t)) return storage.isRunning(t);
    if (/^PP-123/.test(t)) return acid.isRunning(t);
    return !/B$/.test(t);
  };
  let last = null;
  const step = (n, dt) => {
    for (let i = 0; i < n; i++) {
      base.step(dt);
      last = Chain.couple({ base, line, storage, acid, turbine }, run);
      line.step(dt * base.speed());
      storage.step(); acid.step(); turbine.step();
    }
    return last;
  };
  return { base, line, storage, acid, turbine, off, step, set: (t, v) => { off[t] = !v; }, last: () => last };
}

// 1. проектная точка
const P = plant();
let c = P.step(300, 1);
ok('сера с лент ≈ проектные 20,4 т/ч', Math.abs(c.melt - 20.4) < 1.5, f1(c.melt) + ' т/ч');
ok('печь получает серу с плавления', Math.abs(P.line.sulfur() - c.melt) < 0.5, f1(P.line.sulfur()) + ' т/ч');
ok('нагрузка линии ≈ 1', Math.abs(c.load - 1) < 0.08, f1(c.load));
ok('кислота на склад 123 ≈ 66,5 т/ч (94 %, PFD поток 69)', Math.abs(c.acidIn - 66.5) < 5, f1(c.acidIn) + ' т/ч');
const steam0 = P.turbine.get('f:steam');
ok('пар на турбину ≈ 82 т/ч', Math.abs(steam0 - 82) < 7, f1(steam0) + ' т/ч');
const lv = P.storage.get('tag:LT-12201A');
ok('уровень LT-12201A = запас склада в модели линии', Math.abs(lv - P.line.line.feed.level() * 12000) < 1, lv + ' мм');

// 2. уставка конвейеров 60 % — меняется весь тракт
const T0 = P.line.get('tag:TE-11201'), F0 = P.acid.get('f:in');
const sp = P.base.sp ? P.base.sp('CV-12101A') : null;
const nom = P.base.units['CV-12101A'].sp;
P.base.setSp('CV-12101A', nom * 0.6); P.base.setSp('CV-12101B', nom * 0.6);
c = P.step(900, 1);
ok('сера с лент упала до ~60 %', c.melt < 0.75 * 20.4 && c.melt > 0.45 * 20.4, f1(c.melt) + ' т/ч');
ok('печь идёт за лентами', P.line.sulfur() < 0.8 * 20.4, f1(P.line.sulfur()) + ' т/ч');
ok('кислоты на склад меньше', P.acid.get('f:in') < 0.85 * F0, f1(P.acid.get('f:in')) + ' т/ч');
ok('пара на турбину меньше', P.turbine.get('f:steam') < 0.85 * steam0, f1(P.turbine.get('f:steam')) + ' т/ч');
const T1 = P.line.get('tag:TE-11201');
ok('показания печи пересчитаны (TE-11201 сдвинулась)', T0 != null && T1 != null && Math.abs(T1 - T0) > 0.5, f1(T0) + ' → ' + f1(T1) + ' °C');

// 3. отгрузка кислоты — по P&ID 3147-5G123-03: насос своей линии в работе и открыта задвижка кран-трубы
const Q = plant();
Q.step(20, 1);
const FT = (k) => Q.acid.get('tag:FT-12301' + k);
ok('задвижки кран-труб закрыты — расхода нет, хотя насосы в работе', ['A', 'B', 'C', 'D'].every((k) => FT(k) === 0));
Q.acid.setValve('LA', 1); Q.step(2, 1);
ok('открыта кран-труба A, PP-12301A в работе — 50 м³/ч (подача насоса, регламент стр. 220)', FT('A') === 50 && FT('B') === 0, f1(FT('A')) + ' м³/ч');
Q.acid.setRunning('PP-12301A', false); Q.step(2, 1);
ok('PP-12301A стоит — расход по линии A 0', FT('A') === 0);
Q.set('PP-12301B', true); Q.acid.setValve('LB', 1); Q.step(2, 1);
ok('PP-12301B в работе: линия B идёт, линия A без перемычки — нет', FT('B') === 50 && FT('A') === 0);
Q.acid.setValve('LAB', 1); Q.step(2, 1);
ok('перемычка A–B открыта: один насос на две кран-трубы, в сумме не больше 50 м³/ч', FT('A') > 0 && Math.abs(FT('A') + FT('B') - 50) < 0.2, f1(FT('A')) + ' + ' + f1(FT('B')));
Q.acid.setValve('LC', 0.5); Q.acid.setValve('LD', 1); Q.step(2, 1);
ok('кран-трубы C и D — от PP-12302A/B (VE-12302), в сумме не больше 50 м³/ч', FT('C') > 0 && FT('D') > 0 && Math.abs(FT('C') + FT('D') - 50) < 0.2, f1(FT('C')) + ' + ' + f1(FT('D')));
Q.acid.setRunning('PP-12302A', false); Q.step(2, 1);
ok('PP-12302A/B стоят — расход C и D 0', FT('C') === 0 && FT('D') === 0);
Q.acid.setRunning('PP-12302A', true); Q.acid.setValve('OUT_B', 0); Q.step(2, 1);
ok('выход хранилищ закрыт — PP-12301 не качают', FT('A') === 0 && FT('B') === 0);
ok('PP-12303 по умолчанию стоит (постоянного сброса стоков нет)', plant().acid.isRunning('PP-12303') === false);

// 4. насосы перекачки на склад стоят — склад убывает, печь горит на запасе
const R = plant();
R.step(60, 1);
const inv0 = R.line.line.feed.state.inv_t;
R.base.setRunning('PP-11104A', false);
c = R.step(600, 1);
ok('PP-11104A/B стоят — на склад 122 ничего не приходит', c.toStore === 0 && R.storage.get('f:in') === 0);
ok('склад убывает', R.line.line.feed.state.inv_t < inv0 - 1, f1(inv0) + ' → ' + f1(R.line.line.feed.state.inv_t) + ' т');
ok('печь горит на запасе склада', R.line.sulfur() > 18, f1(R.line.sulfur()) + ' т/ч');

// 5. насосы серы на печь стоят — подачи нет
const U = plant();
U.step(60, 1);
U.storage.setRunning('PP-12201A', false);
c = U.step(120, 1);
ok('PP-12201A/B стоят — сера на печь 0', c.furnace === 0 && U.line.sulfur() < 0.01, f1(U.line.sulfur()));
ok('без серы нет кислоты, пар даёт только остаточное тепло печи', c.acidIn < 0.5 && U.turbine.get('f:steam') < 45, f1(U.turbine.get('f:steam')));
U.step(5400, 5);
ok('печь остыла — пара нет', U.turbine.get('f:steam') < 1.5, f1(U.turbine.get('f:steam')));

// детерминизм
for (const f of ['chain.js', 'storage.js', 'acidstore.js', 'turbine.js']) {
  const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
  ok(f + ': без синусов, Date.now и Math.random', !/Math\.sin|Date\.now|Math\.random/.test(src));
}

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nСвязь отделений: в порядке');
