'use strict';
/* Пуск и останов (twin/startup.js): прогон на настоящей сводной модели «Схем»; -v — ход по часам. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };

// модули подключаются как в браузере, в том порядке, в каком их грузит страница
const page = fs.readFileSync(path.join(ROOT, 'scheme.html'), 'utf8');
const ctx = globalThis;
ctx.self = ctx; ctx.window = ctx; ctx.location = { search: '' };
for (const m of page.matchAll(/<script src="((?:twin|pfd|process|scheme)\/[^"]+)"><\/script>/g)) {
  if (/render|shield-src|popup/.test(m[1])) continue;
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'), { filename: m[1] });
}
const from = page.indexOf('function makeAllSim()'), to = page.indexOf('/* компактная шапка: «▴»');
ok('makeAllSim найдена в scheme.html', from > 0 && to > from);
vm.runInThisContext(page.slice(from, to) + '\nself.mk = () => withReserve(makeAllSim());');


const f1 = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toString());
function run(id) {
  const plan = ctx.TwinStartup.PLANS.find((p) => p.id === id), sim = ctx.mk(), log = [];
  const r = ctx.TwinStartup.create(plan, sim, (s, S) => {
    const w = S.linePlant().state.warm, x = { h: s / 3600, brick: w.brick, cat: w.cat.slice(), water: w.water, p: S.get('p1:'), fire: S.get('sulfur'), air: S.get('tag:FT-11301'), t5: S.get('tag:TE-11205A'),
      steam: S.get('tag:FT-11404'), rpm: S.get('tag:HG-11501'), so2: S.get('tag:AIA-11304-SO2'), wt: S.linePlant().conc1(), gas: S.get('tag:FT-11203'), step: r ? r.events.length : 1 };
    log.push(x);
    if (process.argv.includes('-v') && !(log.length % 6)) console.log(x.step, f1(x.h) + ' ч', 'печь', f1(x.brick), f1(x.t5), 'слои', x.cat.map(Math.round).join('/'), 'вода', f1(x.water), 'пар', f1(x.steam), 'сера', f1(x.fire), 'возд', Math.round(x.air), 'p0,8', f1(x.p * 10), 'SO2', f1(x.so2), 'кислота', f1(x.wt), 'газ', f1(x.gas), 'об', f1(x.rpm));
  });
  while (!r.next()) if (r.time() > 400 * 3600) break;
  if (process.argv.includes('-v')) r.events.forEach((e) => console.log(f1(e.s / 3600) + ' ч', e.kind, e.text));
  return { r, sim, log, plan };
}
const A = run('start'), B = run('stop');

/* ---- пуск */
{
  const { r, sim, log } = A, w = sim.linePlant().state.warm;
  const steps = r.events.filter((e) => e.kind === 'step'), hours = r.time() / 3600;
  ok('пуск: пройдены все шаги, ни один не просрочен', r.done() && steps.length === A.plan.steps.length && !r.events.some((e) => e.kind === 'late'), f1(hours) + ' ч');
  ok('пуск: до полной нагрузки 55–75 часов (3D-модель — около 66)', steps[10].s / 3600 > 55 && steps[10].s / 3600 < 75, f1(steps[10].s / 3600) + ' ч');
  const rate = (a, get) => Math.max(...a.slice(1).map((x, i) => (get(x) - get(a[i])) / Math.max(0.1, x.h - a[i].h)));
  const heat = log.filter((x) => x.h > 9 && x.brick < 598 && x.fire < 0.01 && x.gas > 0);
  ok('пуск: печь до 600 °C греется не быстрее 20 °C в час', rate(heat, (x) => x.brick) < 20.5, f1(rate(heat, (x) => x.brick)));
  ok('пуск: катализатор греется не быстрее 10 °C в час', rate(heat, (x) => x.cat[0]) < 10.5, f1(rate(heat, (x) => x.cat[0])));
  ok('пуск: первый слой ни разу не выше 615 °C', Math.max(...log.map((x) => x.cat[0])) <= 615, f1(Math.max(...log.map((x) => x.cat[0]))));
  ok('пуск: перед серой слои не выше 500 °C', Math.max(...log.filter((x) => x.fire < 0.01).map((x) => x.cat[0])) <= 500);
  ok('пуск: котёл закипает от дымовых газов, а пар на турбину идёт только с серой', w.water > 280 && log.filter((x) => x.gas > 0).every((x) => !(x.steam > 0.01)));
  const fire = log.filter((x) => x.fire > 1), P = ctx.mk(); P.step(1);
  ok('пуск: выброс SO₂ велик, пока слои не зажглись, потом возвращается к проекту', fire[0].so2 > 2000 && Math.abs(sim.get('tag:AIA-11304-SO2') - P.get('tag:AIA-11304-SO2')) < 25, f1(Math.max(...fire.map((x) => x.so2))) + ' → ' + f1(sim.get('tag:AIA-11304-SO2')));
  ok('пуск: пар возвращается к проекту', Math.abs(sim.get('tag:FT-11404') / P.get('tag:FT-11404') - 1) < 0.04, f1(sim.get('tag:FT-11404')) + ' т/ч');
  ok('пуск: пар 0,8 МПа держится весь пуск', Math.min(...log.slice(4).map((x) => x.p)) > 0.7, f1(Math.min(...log.slice(4).map((x) => x.p))));
}
/* ---- останов */
{
  const { r, sim, log } = B, w = sim.linePlant().state.warm;
  ok('останов: пройдены все шаги, ни один не просрочен', r.done() && !r.events.some((e) => e.kind === 'late'), f1(r.time() / 3600) + ' ч');
  ok('останов: печь и катализатор остыли до 100 °C', w.brick <= 100 && Math.max(...w.cat) <= 100, f1(w.brick));
  const from0 = r.events.find((e) => e.text === 'Остывание воздухом').s / 3600 + 1, cool = log.filter((x) => x.h > from0);
  const drop = Math.max(...cool.slice(1).map((x, i) => (cool[i].brick - x.brick) / Math.max(0.1, x.h - cool[i].h)));
  ok('останов: печь остывает не быстрее 40 °C в час (регламент, стр. 164)', drop <= 40, f1(drop));
  ok('останов: кислоту приходится менять, без серы она разбавляется', r.events.some((e) => e.kind === 'acid'), r.events.filter((e) => e.kind === 'acid').length + ' замен');
  ok('у каждого шага назван источник', ctx.TwinStartup.PLANS.every((p) => p.steps.every((x) => x.title && x.src)));
}

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nПуск и останов проходят по регламенту');
