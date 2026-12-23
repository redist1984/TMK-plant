'use strict';
/* Учебные аварии (twin/drills.js): прогон на настоящей сводной модели «Схем» — makeAllSim из scheme.html. */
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

const keys = ctx.TmkShieldIlk.keymapOf(JSON.parse(fs.readFileSync(path.join(ROOT, 'scheme/dept-all.json'), 'utf8')).instr);
const D = ctx.TwinDrills, R = {};
for (const d of D.DRILLS) {
  const ilk = ctx.TmkShieldIlk.create(ctx.TWIN_ILK, ctx.TWIN_ILK.items.map((x) => x.id));
  ilk.setKeys(keys);
  R[d.id] = D.run(d, ctx.mk(), ilk);
  const r = R[d.id];
  if (process.argv.includes('-v')) { console.log('\n## ' + d.title); r.events.forEach((e) => console.log('  ' + e.s + ' с', e.kind, e.tag, e.trip === false ? '(сигнал)' : '', e.why || '')); r.before.forEach((b, i) => console.log('   ', b.title, b.v, '→', r.after[i].v)); }
  ok(d.id + ': показания есть до и после', r.before.concat(r.after).every((x) => x.v !== null), r.before.filter((x) => x.v === null).map((x) => x.title).join(', ') || undefined);
  ok(d.id + ': первым идёт сам отказ, время не убывает', r.events[0].kind === 'fault' && r.events.every((e, i) => !i || e.s >= r.events[i - 1].s));
  ok(d.id + ': у каждого действия оператора назван источник', d.steps.length > 0 && d.steps.every((s) => s[0] && s[1]));
}
const has = (id, tag) => R[id].events.some((e) => e.tag === tag && e.trip !== false);
const at = (id, tag) => (R[id].events.find((e) => e.tag === tag && e.trip !== false) || {}).s;
ok('питательные насосы: F-1 и B-PROC останавливают воздуходувку и серу', ['F-1', 'B-PROC', 'BO-11301', 'PP-12201A'].every((t) => has('feedwater', t)));
ok('вода 133: B-TRIP раньше останова воздуходувки или вместе с ним, затем F-1', has('cw133', 'B-TRIP') && at('cw133', 'BO-11301') >= at('cw133', 'B-TRIP') && has('cw133', 'F-1'));
ok('вода 134: турбина останавливается по вакууму, печь работает', has('cw134', 'T-11') && has('cw134', 'ST-11501') && !has('cw134', 'F-1'));
ok('воздух КИП: блокировок нет, запаса ресиверов хватает на минуты', !R.air.events.some((e) => e.kind === 'ilk') && R.air.events.some((e) => e.kind === 'zero' && e.s > 180 && e.s < 900));
ok('деаэратор: уровень падает', R.demin.after[0].v < R.demin.before[0].v - 100);
ok('воздуходувка: сера прекращается', has('blower', 'F-1') && R.blower.after[0].v < 0.1);
ok('подшипник: сначала сигнал, через 5 минут останов', R.bearing.events.some((e) => e.tag === 'T-04' && e.trip === false && e.s < 60) && at('bearing', 'T-04') >= 300 && has('bearing', 'ST-11501'));
ok('защита генератора: T-16 останавливает турбину', has('generator', 'T-16') && has('generator', 'ST-11501'));

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nУчебные аварии: порядок срабатывания считается моделью');
