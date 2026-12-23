'use strict';
/*
 * Проверки электрики механизмов.
 * Смысл: на густой сере растёт мощность и ток, обратный сигнал падает,
 * при перегрузке появляется авария, стоящий механизм ничего не потребляет.
 */

const M = require('./motors.js');

let failed = 0;
const ok = (n, c, e) => {
  if (!c) failed++;
  console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : ''));
};

// 1. Паспортные данные на месте
{
  const s = M.state('AG-11101A', { running: true, visc: 1 });
  ok('мощность мешалки 30 кВт по чертежу поставщика', M.RATED['AG-11101A'].kw === 30, String(s.rated));
  ok('нормальная вязкость — мощность около 72 % от номинала', Math.abs(s.power - 21.6) < 2, s.power + ' кВт');
}

// 2. Густая сера: мощность и ток растут, обратный сигнал падает
{
  const thin = M.state('AG-11101A', { running: true, visc: 1 });
  const thick = M.state('AG-11101A', { running: true, visc: 2.5 });
  ok('на густой сере мощность выше', thick.power > thin.power, thin.power + ' → ' + thick.power + ' кВт');
  ok('ток растёт', thick.current > thin.current, thin.current + ' → ' + thick.current + ' А');
  ok('обратный сигнал падает', thick.feedback < thin.feedback * 0.8, thin.feedback + ' → ' + thick.feedback);
}

// 3. Перегрузка даёт аварию
{
  const hard = M.state('AG-11101A', { running: true, visc: 3.5 });
  ok('перегрузка помечена как авария', hard.alarm === true, hard.current + ' А при 57 А номинала');
}

// 4. Стоящий механизм ничего не потребляет
{
  const off = M.state('PP-11101A', { running: false, visc: 2 });
  ok('останов — мощность ноль', off.power === 0 && off.current === 0, off.power + ' кВт');
  ok('останов — обратный сигнал ноль', off.feedback === 0, String(off.feedback));
}

// 5. Насосы и мешалки различаются паспортом
{
  const p = M.state('PP-11103A', { running: true, visc: 1 });
  ok('у насоса есть номинальная подача', p.q === 80, String(p.q));
  ok('у мешалки есть обороты', M.state('AG-11102', { running: true }).rpm === 53, 'об/мин');
}

// 6. Неизвестный тег не ломает расчёт
{
  ok('неизвестный тег → null', M.state('XX-1', {}) === null);
}

console.log('');
if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Электрика механизмов работает.');
