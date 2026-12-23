'use strict';
/* Отказы оборудования (twin/faults.js): прогон на настоящей сводной модели «Схем»; -v — лента событий и числа.
   Прогоны независимы: node twin/faults.selftest.js считает их в нескольких процессах сразу. */
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process'), os = require('os');
const ROOT = path.join(__dirname, '..');

function load() {
  // модули подключаются как в браузере, в том порядке, в каком их грузит страница
  const page = fs.readFileSync(path.join(ROOT, 'scheme.html'), 'utf8'), ctx = globalThis;
  ctx.self = ctx; ctx.window = ctx; ctx.location = { search: '' };
  for (const m of page.matchAll(/<script src="((?:twin|pfd|process|scheme)\/[^"]+)"><\/script>/g)) {
    if (/render|shield-src|popup/.test(m[1])) continue;
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, m[1]), 'utf8'), { filename: m[1] });
  }
  const from = page.indexOf('function makeAllSim()'), to = page.indexOf('/* компактная шапка: «▴»');
  vm.runInThisContext(page.slice(from, to) + '\nself.mk = () => withReserve(makeAllSim());');
  return ctx;
}

function child() {                  // дочерний процесс: свои отказы, ответ — одной строкой JSON
  const ctx = load(), out = {};
  const keys = ctx.TmkShieldIlk.keymapOf(JSON.parse(fs.readFileSync(path.join(ROOT, 'scheme/dept-all.json'), 'utf8')).instr);
  for (const id of process.argv[3].split(',')) {
    if (id === 'zero') {                            // отказ задан и убран: режим тот же, что у исправного завода
      const a = ctx.mk(), b = ctx.mk(), F = ctx.TwinFaults.FAULTS;
      for (const S of [a, b]) S.setSpeed(30);
      a.step(1); b.step(1);
      for (const f of F) a.setFault(f.id, f.typ);
      const n = a.faults().length;
      for (const f of F) a.setFault(f.id, 0);
      for (let i = 0; i < 20; i++) { a.step(1); b.step(1); }
      const watch = [...new Set(F.flatMap((f) => f.watch.map((w) => w[1])))];
      out.zero = { n, left: a.faults().length, all: F.length, diff: watch.filter((k) => a.get(k) !== b.get(k)) };
      continue;
    }
    const ilk = ctx.TmkShieldIlk.create(ctx.TWIN_ILK, ctx.TWIN_ILK.items.map((x) => x.id));
    ilk.setKeys(keys);
    out[id] = ctx.TwinDrills.run(ctx.TwinFaults.drill(ctx.TwinFaults.BY_ID[id]), ctx.mk(), ilk);
  }
  process.stdout.write(JSON.stringify(out));
}

const { FAULTS } = require('./faults.js');
let bad = 0;
const ok = (n, c, e) => { if (!c) bad++; console.log((c ? 'OK   ' : 'ПЛОХО ') + n + (e != null ? ' — ' + e : '')); };
function main() {
  const jobs = FAULTS.slice().sort((a, b) => b.hours - a.hours).map((f) => f.id).concat('zero'), N = Math.max(2, Math.min(4, os.cpus().length));
  const packs = Array.from({ length: N }, (_, i) => jobs.filter((_, j) => j % N === i).join(','));
  Promise.all(packs.map((p) => new Promise((res, rej) => cp.execFile(process.execPath, [__filename, '--run', p], { maxBuffer: 1 << 26 }, (e, out, err) => (e ? rej(new Error(err || e)) : res(JSON.parse(out)))))))
    .then((all) => check(Object.assign({}, ...all))).catch((e) => { console.error(e); process.exit(1); });
}
if (process.argv[2] === '--run') child(); else main();

function check(R) {
  for (const f of FAULTS) {
    const r = R[f.id];
    if (process.argv.includes('-v')) {
      console.log('\n## ' + f.id + ': ' + f.title);
      r.events.forEach((e) => console.log('  ' + Math.round(e.s / 60) + ' мин', e.kind, e.tag, e.kind === 'ilk' ? e.why : e.text, e.up == null ? '' : e.up ? '↑' : '↓', e.value == null ? '' : e.value));
      r.before.forEach((b, i) => console.log('    ' + b.title + ': ' + (b.v == null ? '—' : b.v.toFixed(b.digits)) + ' → ' + (r.after[i].v == null ? '—' : r.after[i].v.toFixed(b.digits)) + ' ' + b.unit));
    }
    ok(f.id + ': до отказа есть все показания', r.before.every((x) => x.v !== null), r.before.filter((x) => x.v === null).map((x) => x.title).join(', ') || undefined);
    ok(f.id + ': последствия видны по приборам', r.events.some((e) => ['sign', 'limit', 'ilk', 'stop'].includes(e.kind)));
    ok(f.id + ': у действий есть источник', f.steps.length > 0 && f.steps.every((s) => s[0] && s[1]) && f.typ <= f.max && !!f.effect);
  }
  const at = (id, tag, kind) => { const e = R[id].events.find((x) => x.tag === tag && (!kind || x.kind === kind)); return e ? e.s : null; };
  const val = (id, key, w) => R[id][w || 'after'][FAULTS.find((f) => f.id === id).watch.findIndex((x) => x[1] === key)].v;
  const SO2 = 'tag:AIA-11304-SO2', up = (id) => val(id, SO2) / val(id, SO2, 'before');
  ok('ложных событий нет: подпитка бассейнов в ленту не попадает', !FAULTS.some((f) => R[f.id].events.some((e) => /^I-13/.test(e.tag))));
  ok('кислота в воде: pH падает первым, выпуск — на величину течи', R.acidwater.events[1].tag === 'tag:PHT-11301' && Math.abs(val('acidwater', 'pfd:69:t_h', 'before') - val('acidwater', 'pfd:69:t_h') - 2) < 0.3);
  ok('течь сборника больше выпуска: вывод закрыт, уровень ниже уставки 900 мм', val('spill', 'pfd:69:t_h') < 1);
  ok('течь котла: пара меньше, а разница между водой и паром выросла на утечку', val('boiler', 'tag:FT-11404') < 80
    && Math.abs(val('boiler', 'tag:FT-11401') - val('boiler', 'tag:FT-11404') - (val('boiler', 'tag:FT-11401', 'before') - val('boiler', 'tag:FT-11404', 'before')) - 12) < 0.6);
  ok('течь экономайзера: питательной воды больше на величину утечки, пара столько же', Math.abs(val('eco', 'tag:FT-11401') - val('eco', 'tag:FT-11401', 'before') - 12) < 0.5
    && Math.abs(val('eco', 'tag:FT-11404') - val('eco', 'tag:FT-11404', 'before')) < 0.5);
  ok('вода в газе разбавляет кислоту и поднимает выброс', val('boiler', 'pfd:51:wt') < 98 && val('eco', 'pfd:51:wt') < 98 && up('boiler') > 1.1 && up('eco') > 1.1);
  ok('газ мимо 1-й абсорбции: конверсия ниже, выброс больше', val('gasgas', 'calc:conv') < val('gasgas', 'calc:conv', 'before') - 0.1 && up('gasgas') > 1.5);
  ok('забитые форсунки: пока есть запас 5 %, сера не падает; потом меньше серы и пара', at('nozzles', 'sulfur') > 1500 && val('nozzles', 'sulfur') < 13.5 && val('nozzles', 'tag:FT-11404') < 60);
  ok('засор тракта: воздуха меньше, печь горячее, давление перед засором выше', val('bed1', 'tag:FT-11301') < 115000 && val('bed1', 'pfd:5:T') > val('bed1', 'pfd:5:T', 'before') + 50 && val('bed1', 'pfd:9:p') > 44);
  ok('засор свечей: перепад выходит за уставку 2,5 кПа раньше, чем воздух падает на 5 %', at('candles1', 'tag:PDT-11305', 'limit') < at('candles1', 'tag:FT-11301'));
  ok('холодильник, градирня, вода: кислота горячее', ['foul2', 'tower133', 'cwdry', 'wearcw'].every((id) => val(id, 'pfd:51:T') > 94));
  ok('грязный конденсатор: сигнал по вакууму T-11, турбина работает', at('condenser', 'T-11') > 0 && val('condenser', 'tag:HG-11501') === 3000);
  ok('износ насоса 1-й абсорбции: кислота крепнет до предела 99,8 %', val('wearabs1', 'pfd:61:wt') > 99.7 && up('wearabs1') > 1.5);
  ok('износ питательного насоса: заметно после запаса 18 %, затем F-1 останавливает печь', at('wearfeed', 'tag:LT-11401A~C') > 0.18 / 0.25 * 3600 - 60 && at('wearfeed', 'F-1') > at('wearfeed', 'tag:LT-11401A~C') && val('wearfeed', 'sulfur') < 0.1);
  ok('слабый катализатор: первый слой холоднее, второй горячее', val('catalyst', 'pfd:10:T') < 560 && val('catalyst', 'pfd:12:T') > val('catalyst', 'pfd:12:T', 'before') + 10);
  ok('градирни 134: турбина останавливается', at('tower134', 'ST-11501', 'stop') > 0);
  ok('утечка воздуха КИП: давление падает', val('airleak', 'tag:PT-13602') < 0.5);
  ok('отказ убран — завод возвращается точно в проектный режим', R.zero.n === R.zero.all && R.zero.left === 0 && !R.zero.diff.length, R.zero.diff.join(', ') || undefined);
}
