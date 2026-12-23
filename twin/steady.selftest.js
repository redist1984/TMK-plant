'use strict';
/*
 * Установившийся режим без тревог (замечание владельца 11.11.2026: «почему при
 * устоявшемся режиме появляются алармы?»).
 *
 * Проектная точка, оставленная сама себе, не должна никуда уходить ни при какой
 * скорости времени щита (×1 … ×3600):
 *   1. плавление 111 (scheme/sim.js): шаг модели делится, температура серы, подача и
 *      уровень башни не раскачиваются, тревог и блокировок нет;
 *   2. резервуар серы 122 (twin/storage.js): температура держится 140 °C, а не падает к 125;
 *   3. щит: позиции деаэратора с номером 114.xxx привязаны к модели (scheme/shield-bind.js).
 */
global.self = global;
const R = require('path').join(__dirname, '..') + '/';
for (const [n, f] of [['TwinTank', 'twin/tank.js'], ['TwinVessels', 'twin/vessels.js'], ['TwinMelt', 'twin/melt.js'],
  ['TwinThermal', 'twin/thermal.js'], ['TwinPhysics', 'twin/physics.js'], ['TwinPid', 'twin/pid.js'], ['TwinLimits', 'twin/limits.js'],
  ['TwinTracing', 'twin/tracing.js'], ['TwinJournal', 'twin/journal.js'], ['TwinMotors', 'twin/motors.js'], ['TwinProcess', 'twin/process.js']]) {
  if (!self[n]) self[n] = require(R + f);
}

let failed = 0;
const ok = (n, c, e) => { if (!c) failed++; console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : '')); };

// 1. плавление 111: 200 ч модели на ×600 и ×3600 (тик щита 0,25 с)
for (const speed of [600, 3600]) {
  const S = require(R + 'scheme/sim.js').create();
  S.setSpeed(speed);
  const ticks = Math.ceil(200 * 3600 / speed / 0.25);
  let tMin = Infinity, tMax = -Infinity, qMin = Infinity, al = new Set();
  for (let i = 0; i < ticks; i++) {
    S.step(0.25);
    const t = S.get('melt.tMelt'), q = S.get('melt.sulfur');
    if (i > ticks / 10) { tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); qMin = Math.min(qMin, q); }
    for (const a of S.alarms()) al.add(a.tag + ':' + a.kind);
    for (const a of S.interlocks()) al.add(a.action);
  }
  ok('×' + speed + ': температура плавления держится 135…150 °C', tMin > 135 && tMax < 150, tMin.toFixed(1) + '…' + tMax.toFixed(1) + ' °C');
  ok('×' + speed + ': подача серы не проваливается', qMin > 19.5, 'мин. ' + qMin.toFixed(2) + ' т/ч');
  ok('×' + speed + ': тревог и блокировок нет', al.size === 0, [...al].join(', ') || 'нет');
  ok('×' + speed + ': уровень TK-11102 держит насос PP-11101', Math.abs(S.state.levels['LT-11101'] - 1500) < 15, S.state.levels['LT-11101'].toFixed(0) + ' мм');
  ok('×' + speed + ': пар на обогрев труб 0,5 МПа, 1,93 т/ч', Math.abs(S.get('p05:') - 0.5) < 0.01 && Math.abs(S.get('steam:trace') - 1.932) < 0.03, S.get('p05:').toFixed(3) + ' МПа, ' + S.get('steam:trace').toFixed(2) + ' т/ч');
  ok('×' + speed + ': уровень башни LT-11106 не копится', Math.abs(S.state.levels['LT-11106'] - 1600) < 5, S.state.levels['LT-11106'].toFixed(0) + ' мм');
}

// 2. резервуар серы 122: сутки и неделя модели
{
  const St = require(R + 'twin/storage.js');
  const s = St.create();
  for (let i = 0; i < 7 * 86400; i++) s.step();
  const t = s.get('tag:TE-12201');
  ok('резервуар 122: температура серы держится у 140 °C', Math.abs(t - 140) < 1, t + ' °C');
  s.couple({ inflow: 10 });
  for (let i = 0; i < 86400; i++) s.step();
  ok('резервуар 122: при половинном приходе — тоже 140 °C', Math.abs(s.get('tag:TE-12201') - 140) < 1, s.get('tag:TE-12201') + ' °C');
}

// 3. щит: деаэратор 114.xxx привязан к модели
{
  const B = require(R + 'scheme/shield-bind.js');
  const instr = require(R + 'scheme/dept-all.json').instr;
  const b = B.build([['PICA_114.152', 'МПа'], ['TI_114.152', '°C'], ['FIQ_114.152', 'т/ч']], instr).bind;
  ok('щит: давление и температура деаэратора — из модели (PT-114.152, TE-114.152)',
    b['PICA_114.152'] && b['PICA_114.152'].tag === 'PT-114.152' && b['TI_114.152'] && b['TI_114.152'].tag === 'TE-114.152');
}

if (failed) { console.log('\nУстановившийся режим: ошибок ' + failed); process.exit(1); }
console.log('\nУстановившийся режим держится без тревог.');
