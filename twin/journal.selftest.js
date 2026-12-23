'use strict';
/*
 * Проверки журнала событий.
 * Смысл: события записываются, аварии ждут квитирования, дребезг не копится,
 * размер журнала ограничен.
 */

const J = require('./journal.js');

let failed = 0;
const ok = (n, c, e) => {
  if (!c) failed++;
  console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : ''));
};

// 1. Запись и порядок: новые сверху
{
  const j = J.create();
  j.add('unit', 'PP-11101A', 'пуск', 10);
  j.add('unit', 'PP-11101A', 'останов', 20);
  const l = j.list();
  ok('оба события записаны', l.length === 2, String(l.length));
  ok('новое сверху', l[0].text === 'останов', l[0].text);
  ok('время сохранено', l[0].t === 20, String(l[0].t));
}

// 2. Аварии ждут квитирования, механизмы — нет
{
  const j = J.create();
  j.add('unit', 'CV-12101A', 'останов', 5);
  j.add('alarm', 'LT-11101', 'аварийно высокий', 6);
  j.add('interlock', 'LT-11101', 'перелив, подача прекращена', 6);
  ok('непринятых два', j.pending().length === 2, String(j.pending().length));
  j.ackAll();
  ok('после квитирования пусто', j.pending().length === 0);
  ok('механизм не считается аварией', j.list({ type: 'unit' }).length === 1);
}

// 3. Квитирование одного
{
  const j = J.create();
  const a = j.add('alarm', 'TE-11101A', 'перегрев', 7);
  j.add('alarm', 'LT-11103', 'низкий', 8);
  ok('квитировано одно', j.ack(a.id) === true && j.pending().length === 1, String(j.pending().length));
}

// 4. Дребезг не копится
{
  const j = J.create();
  j.addOnce('alarm', 'PT-11104', 'низкое', 10, 60);
  j.addOnce('alarm', 'PT-11104', 'низкое', 20, 60);
  j.addOnce('alarm', 'PT-11104', 'низкое', 200, 60);
  ok('дребезг схлопнут', j.list().length === 2, String(j.list().length));
}

// 5. Размер журнала ограничен
{
  const j = J.create({ size: 10 });
  for (let i = 0; i < 25; i++) j.add('process', 'X', 'шаг ' + i, i);
  ok('журнал не растёт бесконечно', j.list().length === 10, String(j.list().length));
  ok('остались последние', j.list()[0].text === 'шаг 24', j.list()[0].text);
}

// 6. Фильтр по тегу
{
  const j = J.create();
  j.add('unit', 'A', 'пуск', 1);
  j.add('unit', 'B', 'пуск', 2);
  ok('фильтр по тегу', j.list({ tag: 'B' }).length === 1);
}

console.log('');
if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Журнал событий работает.');
