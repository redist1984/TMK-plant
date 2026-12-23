'use strict';
/*
 * Проверки проигрывания последствий.
 * Сценарий считается тем же расчётом, что и двойник, поэтому проверяем
 * не «числа совпали», а поведение: в какую сторону и что ловится.
 */

const S = require('./scenario.js');
const M = require('./model.js');

let failed = 0;
const ok = (n, c, e) => {
  if (!c) failed++;
  console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : ''));
};

const solve = (c) => M.solve(c);
const base = { sulfur: 20.48, air: 1.0 };

// 1. Прикрытие клапана: кислота падает
const close = S.run({ base, actionId: 'valve-close', minutes: 30, solve, nominal: 20.48, level: 1500 });
ok('сценариев пять', S.ACTIONS.length === 5, S.ACTIONS.length);
ok('прикрытие клапана снижает кислоту', close.final.acid < 40, close.final.acid + ' т/ч');
ok('есть вывод словами', typeof close.verdict === 'string' && close.verdict.length > 10, close.verdict.slice(0, 60));
ok('ряд насчитан', close.series.length === 181, close.series.length);

// 2. Снижение воздуха: конверсия и выброс
const air = S.run({ base, actionId: 'air-down', minutes: 30, solve, nominal: 20.48, level: 1500 });
ok('снижение воздуха ухудшает выброс', air.final.so2 > 300, air.final.so2 + ' мг/нм³');
ok('событие по SO2 поймано', air.events.some((e) => e.id === 'so2'));
ok('первое нарушение — выброс', air.firstBad && /выброс/i.test(air.firstBad.text), air.firstBad && air.firstBad.text);

// 3. Полное открытие: кислота не падает, нарушений нет
const open = S.run({ base, actionId: 'valve-open', minutes: 30, solve, nominal: 20.48, level: 1500 });
ok('полное открытие не роняет кислоту', open.final.acid > 60, open.final.acid + ' т/ч');

// 4. Останов подачи серы: кислота падает до нуля, уровень падает
const stop = S.run({ base, actionId: 'stop-sulfur', minutes: 60, solve, nominal: 20.48, level: 1500 });
ok('без серы кислота падает', stop.final.acid < 5, stop.final.acid + ' т/ч');
// плавление не остановлено, а горения нет — уровень в чане растёт
ok('уровень растёт, а не падает', stop.final.level > 1500, stop.final.level + ' мм');
ok('вывод про остановку подачи', /прекращена/.test(stop.verdict), stop.verdict.slice(0, 60));

// 5. Ограничение времени
const short = S.run({ base, actionId: 'air-down', minutes: 5, solve, nominal: 20.48, level: 1500 });
ok('5 минут — 31 точка', short.series.length === 31, short.series.length);

// 6. Длительность зажимается в разумные пределы
const huge = S.run({ base, actionId: 'air-down', minutes: 999, solve, nominal: 20.48, level: 1500 });
ok('999 минут зажаты до 240', huge.minutes === 240, huge.minutes + ' мин');

console.log('');
console.log('пример вывода:');
console.log('  прикрыть клапан → ' + close.verdict);
console.log('  воздух 80 %    → ' + air.verdict);
console.log('');
if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Проигрывание последствий работает.');
