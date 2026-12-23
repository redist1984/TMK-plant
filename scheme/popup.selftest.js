'use strict';
// Проверка данных всплывающих окон «Схем» (scheme/popup.js) на реальных данных проекта:
// таблица DCS, перечень блокировок, нормы регламента, схемы отделений.
const fs = require('fs');
const path = require('path');
const P = require('./popup.js');
const SIG = require('../twin/dcs-signals.data.js');
const ILK = require('../twin/interlocks.data.js');
const REG = require('../twin/reglament.js');

let bad = 0;
const ok = (name, cond, info) => {
  console.log((cond ? 'OK   ' : 'ПЛОХО ') + name + (info ? ' — ' + info : ''));
  if (!cond) bad++;
};

// описание и уставки из таблицы DCS
const lt = P.signal('LT-11101', SIG);
ok('LT-11101 есть в таблице DCS', !!lt);
ok('описание — русская часть строки', P.ruDesc(lt.desc) === 'Уровень в чане первичной фильтрации', P.ruDesc(lt.desc));
ok('уставки LT-11101: LL 500, H 2200', JSON.stringify(P.limits(lt)) === '[{"k":"LL","v":500},{"k":"H","v":2200}]');
ok('тега нет в таблице — null, без выдумок', P.signal('XX-00000', SIG) === null && P.limits(null).length === 0);

ok('единицы: MPa(G) = МПа, mm = мм, ℃ = °C', P.sameUnit('МПа', 'MPa(G)') && P.sameUnit('мм', 'mm') && P.sameUnit('°C', '℃'));
ok('разные единицы не сравниваются', !P.sameUnit('т/ч', 'm3/h') && !P.sameUnit('мм', 'KPa') && !P.sameUnit('pH', null));

// состояние показания
ok('ниже LL — уставка DCS', P.state(400, null, lt) === 'bad');
ok('между уставками — норма', P.state(1500, null, lt) === 'ok');
ok('вне нормы регламента — отклонение', P.state(170, { lo: 175, hi: 180 }, null) === 'warn');
ok('норма «для справки» (check:false) не красит', P.state(170, { lo: 175, hi: 180, check: false }, null) === 'none');
ok('нет показания — нет состояния', P.state(null, { lo: 1, hi: 2 }, lt) === 'none');

// блокировки
const byLt = P.interlocksFor('LT-11101', ILK, 'instr');
ok('LT-11101 — причина I-101 (в перечне LIAS-11101)', byLt.some((x) => x.item.id === 'I-101' && x.role === 'cause'));
const byPump = P.interlocksFor('PP-11101A', ILK, 'unit');
ok('PP-11101A — действие I-101', byPump.some((x) => x.item.id === 'I-101' && x.role === 'effect'));
ok('LT-11401B — причина блокировок «2 из 3»', P.interlocksFor('LT-11401B', ILK, 'instr').length > 0);
ok('чужой тег блокировок не получает', P.interlocksFor('XX-00000', ILK, 'instr').length === 0
  && P.interlocksFor('XX-00000', ILK, 'unit').length === 0);
ok('прибор давления не цепляет уровень с тем же номером', !P.interlocksFor('PT-11101', ILK, 'instr').some((x) => x.item.id === 'I-101'));

const c101 = ILK.items.find((x) => x.id === 'I-101').causes[0].cond;
ok('условие I-101: 400 мм — сработала, 1500 мм — нет', P.condState(c101, 400) === 'trip' && P.condState(c101, 1500) === 'ok');
const unk = [].concat(...ILK.items.map((i) => i.causes)).find((c) => c.cond && c.cond.setpointUnknown);
ok('уставка «**» в проекте — «нет данных», а не сравнение', !!unk && P.condState(unk.cond, 100) === 'unknown');

// каждая блокировка проекта находится хотя бы по одному своему тегу
let lost = [];
for (const it of ILK.items) {
  const tags = [].concat(...(it.effects || []).map((e) => P.expand(e.tag)), ...(it.applied || []).map(P.expand), ...(it.equip || []).map(P.expand));
  const viaUnit = tags.some((t) => P.interlocksFor(t, ILK, 'unit').some((x) => x.item.id === it.id));
  const viaCause = (it.causes || []).some((c) => P.expand(c.tag).some((t) => P.interlocksFor(t, ILK, 'instr').some((x) => x.item.id === it.id)));
  if (!viaUnit && !viaCause) lost.push(it.id);
}
ok('все ' + ILK.items.length + ' блокировок находятся по своим тегам', lost.length === 0, lost.join(', '));

// на схемах отделений есть элементы с блокировками, уставками и нормами
let nIlk = 0, nSig = 0, nNorm = 0, nInstr = 0;
for (const f of fs.readdirSync(__dirname).filter((x) => /^dept-\d+\.json$/.test(x))) {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
  for (const it of d.instr || []) {
    nInstr++;
    if (P.interlocksFor(it.tag, ILK, 'instr').length) nIlk++;
    if (P.signal(it.tag, SIG)) nSig++;
    if (REG.normFor(it.tag, it.unit)) nNorm++;
  }
  for (const eq of d.equipment || []) if (P.interlocksFor(eq.tag, ILK, 'unit').length) nIlk++;
}
ok('приборы схем с строкой DCS', nSig > 50, nSig + ' из ' + nInstr);
ok('приборы схем с нормой регламента', nNorm > 10, String(nNorm));
ok('элементы схем с блокировками', nIlk > 10, String(nIlk));

// парные агрегаты
ok('пара насоса A ↔ B', P.pairTag('PP-11101A') === 'PP-11101B' && P.pairTag('PP-11101B') === 'PP-11101A' && P.pairTag('TK-11102') === null);

// история и тренд
const H = P.makeHistory(5);
ok('пустая история — тренда нет', P.sparkPath(H.get('k'), 100, 30, P.axis(H.get('k'))) === '');
for (let i = 0; i < 8; i++) H.push('k', i);
H.push('k', null); H.push('k', NaN);
ok('буфер хранит последние 5 точек, пропуски не пишет', H.get('k').join() === '3,4,5,6,7');
const ax = P.axis(H.get('k'), [0, 10]);
ok('ось тренда включает норму и уставки', ax.lo < 0 && ax.hi > 10);
const d = P.sparkPath(H.get('k'), 100, 30, ax);
ok('линия тренда: 5 точек от 0 до 100', d.startsWith('M0 ') && d.split('L').length === 5 && d.includes('L100 '));
const flat = P.axis([5, 5, 5]);
ok('ровная линия не делит на ноль', flat.hi > flat.lo && isFinite(P.yOf(5, 30, flat)));
H.clear();
ok('история очищается при смене отделения', H.get('k').length === 0);

ok('формат чисел', P.fmt(0.7812) === '0,781' && P.fmt(178.44) === '178,4' && P.fmt(11160) === '11160' && P.fmt(null) === '—');

// браузерная обёртка
const src = fs.readFileSync(path.join(__dirname, 'popup.js'), 'utf8');
ok('без Date.now и Math.random', !/Date\.now|Math\.random/.test(src));

if (bad) { console.error('\nОшибок: ' + bad); process.exit(1); }
console.log('\nВсплывающие окна: данные в порядке');
