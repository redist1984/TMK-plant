'use strict';
/* Сигналы блокировок (twin/ilk-signals.js), уровень барабана (twin/drum.js) и разбор уставок словами. */
const I = require('./ilk-signals.js'), Drum = require('./drum.js'), S = require('./signals.js');
const L = require('./logic.js'), St = require('./state.js'), Turbine = require('./turbine.js');
const Comb = require('./combustion.js'), D = require('./interlocks.data.js');

let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
const near = (a, b, t) => a != null && Math.abs(a - b) <= t;

/* 1. уставки словами */
const sp = (text, tag) => S.setpoints({ op: null, text, setpointUnknown: true }, tag).map((x) => x.op + x.value).join(' ');
ok('«выше или ниже уставки» — PT-11405: только H, нижней в DCS нет', sp('выше или ниже уставки *', 'PT-11405') === '>7.2');
ok('«2 из 3 ≤ ** мм» — барабан, −75 мм', sp('2 из 3 ≤ ** мм', 'LT-11401A/B/C') === '<=-75');
ok('«≥ ** мм (после аварийного слива)» — своей уставки в DCS нет', sp('2 из 3 ≥ ** мм (после аварийного слива HV-11401 и выдержки)', 'LT-11401A/B/C') === '');
ok('диапазон букв PS1200B~D', St.expandTag('PS1200B~D').join() === 'PS1200B,PS1200C,PS1200D');

/* 2. связка «и»: известная невыполненная причина решает, иначе — «нет данных» */
ok('«и»: ложь + неизвестно = не сработала', L.combine('and', [{ ok: false }, { ok: null }]).ok === false);
ok('«и»: истина + неизвестно = неизвестно', L.combine('and', [{ ok: true }, { ok: null }]).ok === null);

/* 3. записи: меняются только причины */
const n = I.normalize(D.items);
ok('записей столько же, действия прежние', n.length === D.items.length && n.every((x, i) => x.effects === D.items[i].effects));
ok('исходные данные не тронуты', D.items.find((x) => x.id === 'T-07').causes[0].cond.type === 'discrete');

/* 4. турбина на проектной и частичной нагрузке — ни одна блокировка не срабатывает */
for (const load of [1, 0.7, 0.3]) {
  const t = Turbine.create({ load });
  const r = L.evaluate({ items: n }, I.signals((k) => t.get(k)), L.makeMemory());
  const got = ['T-07', 'T-10', 'T-11', 'T-17'].map((id) => r.list.find((x) => x.id === id).status);
  ok('турбина, нагрузка ' + load * 100 + ' %: T-07, T-10, T-11, T-17 в норме', got.every((x) => x === 'idle'), got.join(' '));
}
{
  const t = Turbine.create(); t.setRunning('ST-11501', false);
  const s = I.signals((k) => t.get(k));
  const r = L.evaluate({ items: n }, s, L.makeMemory()).list.find((x) => x.id === 'T-17');
  ok('турбина стоит: 0 об/мин, давления масла PS3200G нет — T-17 «нет данных»', s.SE5102 === 0 && r.status === 'unknown');
  const t1 = L.evaluate({ items: n }, s, L.makeMemory()).list.find((x) => x.id === 'T-01');
  ok('турбина стоит: главный насос без давления — пускается только PP-11504', t1.status === 'active' && t1.effects.map((e) => e.tag).join() === 'PP-11504');
}

/* 5. уставки поставщиков: сигнал отдельно, останов отдельно */
{
  const run = (id, st) => L.evaluate({ items: n }, st, L.makeMemory()).list.find((x) => x.id === id);
  const stops = (r) => r.effects.some((e) => e.action === 'stop');
  const base = I.signals((k) => Turbine.create().get(k), () => true);
  // [блокировка, сигналы, что должно быть]: 0 — в норме, 1 — только сигнал, 2 — останов
  const CASES = [
    ['T-02', { PS3200D: 29 }, 0], ['T-02', { PS3200D: 29, PS3200F: 29 }, 2],
    ['T-04', { TIE4200: 80 }, 0], ['T-04', { TIE4201: 90 }, 1], ['T-04', { TIE4203: 100 }, 2],
    ['T-05', { TIE4100: 66 }, 1], ['T-05', { TIE4102: 71 }, 2],
    ['T-06', { LI6105: 140 }, 1], ['T-06', { LI6105: 460 }, 1],
    ['T-08', { ZE5140: 0.9 }, 0], ['T-08', { ZE5140: -1.2 }, 1], ['T-08', { ZE5140: -1.5 }, 2], ['T-08', { ZE5140: 1.6 }, 2],
    ['T-09', { 'VE5191-XY': 0.06 }, 1], ['T-09', { 'VE5193-XY': 0.08 }, 2],
    ['T-12', { LI6104: 290 }, 1], ['T-12', { LI6104: 910 }, 1], ['T-13', { TE2140: 85 }, 1], ['T-14', { PD6502: 0.06 }, 1],
    ['B-TRIP', { 'PIAS-11367': 0.14 }, 2], ['B-TRIP', { 'TIAS-11350~51': 96 }, 1], ['B-TRIP', { 'TIAS-11352~55': 105 }, 1],
    ['B-TRIP', { 'TIAS-11352~55': 111 }, 2], ['B-TRIP', { 'VISA-11350~53': 91 }, 2],
    ['B-P301', { 'TE-PP11301': 70 }, 0], ['B-P302', { 'TE-PP11302': 81 }, 2],
  ];
  for (const [id, x, want] of CASES) {
    const r = run(id, Object.assign({}, base, x));
    const got = !r.fired ? 0 : stops(r) ? 2 : 1;
    ok(id + ' ' + JSON.stringify(x) + ': ' + ['в норме', 'только сигнал', 'останов'][want], got === want, r.status);
  }
  ok('B-OIL: 0,25 МПа — в норме, 0,09 — пуск резервного насоса', run('B-OIL', base).status === 'idle' && run('B-OIL', { 'PIAS-11367': 0.09 }).effects.some((e) => e.action === 'start'));
  ok('воздуходувка стоит — давления масла нет', !('PIAS-11367' in I.signals(() => null, () => false)));
  ok('нормы подшипников «< 65», «< 85» за показание не выдаются', !Object.keys(base).some((k) => /^(TIE|VE|ZE)/.test(k)));
}

{
  const foreign = ['TE-PP11301', 'TIE4200', 'TE-11301', 'HV-11302'];
  const M = { 115: Turbine.create(), 122: require('./storage.js').create(), 123: require('./acidstore.js').create() };
  ok('модели 115, 122, 123 на чужой тег не отвечают', Object.keys(M).every((k) => foreign.every((t) => M[k].get('tag:' + t) == null)));
}

/* 6. барабан */
ok('зеркало барабана 1,96 × 9,55 м', near(Drum.AREA, 18.72, 0.01), Drum.AREA.toFixed(2) + ' м²');
{
  const d = Drum.create(), q = { out_t_h: 86, pumps: 1 };
  for (let i = 0; i < 600; i++) d.step(10, q);
  ok('насос идёт — уровень 0', near(d.level(), 0, 1e-6));
  d.step(60, { out_t_h: 86, pumps: 0 });
  // 86 т/ч = 1,433 т/мин / 0,746 т/м³ / 18,72 м² = 102,6 мм/мин
  ok('оба насоса стоят — минус 103 мм за минуту', near(d.level(), -102.6, 1), d.level().toFixed(1));
  const a = Drum.create(); for (let i = 0; i < 60; i++) a.step(1, { out_t_h: 86, pumps: 0 });
  ok('от шага времени не зависит', near(a.level(), d.level(), 1e-6));
  const low = d.level(); d.step(60, q);
  ok('пуск насоса: уровень растёт не быстрее его производительности', d.level() > low && near(d.level() - low, (115 * 0.931 - 86) / 60 / 0.746 / Drum.AREA * 1000, 0.5));
  for (let i = 0; i < 100; i++) d.step(60, q);
  ok('уровень вернулся к нулю', near(d.level(), 0, 1e-6));
}
{
  const m = Comb.create();
  for (let i = 0; i < 60; i++) m.step(10);
  const v = m.get('tag:LT-11401B');
  ok('в модели линии: LT-11401 = 0 мм', near(v, 0, 1), v);
  m.setRunning('PP-114.101A', false); m.step(30);
  ok('PP-114.101A остановлен, B в резерве — уровень падает', m.get('level:LT-11401A') < -20, m.get('level:LT-11401A'));
  m.setRunning('PP-114.101B', true); for (let i = 0; i < 60; i++) m.step(10);
  ok('пущен резервный B — уровень вернулся', near(m.get('level:LT-11401A~C'), 0, 1));
}

{ // бак деаэратора: насосы обессоленной воды держат 800 мм, стоят — бак пустеет
  const L = require('./combustion.js').create(), g = () => L.get('level:LT-114.151A,B');
  for (let i = 0; i < 600; i++) L.step(1);
  ok('деаэратор: рабочий уровень 800 мм, ниже слива 950 мм', Math.abs(g() - 800) < 1, g());
  L.setRunning('PP-11305A', false);
  for (let i = 0; i < 300; i++) L.step(1);
  const low = g();
  ok('деаэратор: насосы обессоленной воды стоят — уровень падает', low < 600 && low > 200, Math.round(low) + ' мм через 5 мин');
  L.setRunning('PP-11305B', true);
  for (let i = 0; i < 300; i++) L.step(1);
  ok('деаэратор: пущен резервный насос — уровень растёт', g() > low, Math.round(g()) + ' мм');
}

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nСигналы блокировок: уставки из документов, ложных срабатываний нет');
