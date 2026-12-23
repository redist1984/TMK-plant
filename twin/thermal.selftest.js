'use strict';
/*
 * Проверки теплового баланса.
 * Смысл не в точных числах, а в поведении: проектный режим держит 145 °C,
 * без подачи серы ванна перегревается, без пара — остывает, без откачки
 * уровень растёт.
 */

const T = require('./thermal.js');

let failed = 0;
const ok = (n, c, e) => {
  if (!c) failed++;
  console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : ''));
};

const DESIGN = { feed: { 'TK-11101A': 10.24, 'TK-11101B': 10.24 }, steam_t_h: 1.39, pumpOn: true };

// 1. Проектный режим держит температуру и уровень
{
  const s = T.create();
  for (let i = 0; i < 7200; i++) s.step(1, DESIGN);       // 2 часа
  const t = s.vessels['TK-11101A'].temp;
  const lv = s.vessels['TK-11101A'].level;
  ok('проектный режим держит 145 °C', Math.abs(t - 145) < 1.5, t.toFixed(1) + ' °C');
  ok('уровень ванны не уползает', Math.abs(lv - 4000) < 50, Math.round(lv) + ' мм');
}

// 2. Останов подачи серы: пар берут только на потери, ванна держит рабочую температуру и не перегревается
{
  const s = T.create();
  const stop = { feed: { 'TK-11101A': 0, 'TK-11101B': 0 }, steam_t_h: 1.39, pumpOn: true };
  for (let i = 0; i < 7200; i++) s.step(1, stop);
  const t = s.vessels['TK-11101A'].temp;
  ok('без подачи серы ванна держит 145 °C', Math.abs(t - 145) < 0.5, t.toFixed(1) + ' °C');
}

// 2а. Вся сера в одну ванну: змеевик (0,5 кг пара на кг серы, регламент стр. 13) её плавит, пара хватает — 145 °C
{
  const s = T.create();
  for (let i = 0; i < 14400; i++) s.step(1, { feed: { 'TK-11101A': 10.24, 'TK-11101B': 25 }, steam_t_h: 2.9, pumpOn: true });
  ok('перегруженная ванна B держит температуру', Math.abs(s.vessels['TK-11101B'].temp - 145) < 1, s.vessels['TK-11101B'].temp.toFixed(1) + ' °C');
}

// 3. Пар отключён: ванна остывает
{
  const s = T.create();
  const noSteam = { feed: DESIGN.feed, steam_t_h: 0, pumpOn: true };
  for (let i = 0; i < 7200; i++) s.step(1, noSteam);
  const t = s.vessels['TK-11101A'].temp;
  ok('без пара ванна остывает', t < 140, t.toFixed(1) + ' °C');
}

// 4. Останов откачки: уровень в ванне растёт
{
  const s = T.create();
  const noPump = { feed: DESIGN.feed, steam_t_h: 1.39, pumpOn: false };
  const l0 = s.vessels['TK-11101A'].level;
  for (let i = 0; i < 3600; i++) s.step(1, noPump);
  const l1 = s.vessels['TK-11101A'].level;
  ok('без откачки уровень растёт', l1 > l0 + 100, Math.round(l0) + ' → ' + Math.round(l1) + ' мм');
}

// 5. Приход только от своего конвейера: A кормит A, B не влияет на A
{
  const s = T.create();
  // откачку выключаем, иначе уровень держится постоянным при любом приходе
  const onlyB = { feed: { 'TK-11101A': 0, 'TK-11101B': 20.48 }, steam_t_h: 1.39, pumpOn: false };
  const a0 = s.vessels['TK-11101A'].level;
  for (let i = 0; i < 600; i++) s.step(1, onlyB);
  ok('конвейер B не наполняет ванну A',
    Math.abs(s.vessels['TK-11101A'].level - a0) < 1 && s.vessels['TK-11101B'].level > 4000,
    'A ' + Math.round(s.vessels['TK-11101A'].level) + ', B ' + Math.round(s.vessels['TK-11101B'].level));
}

// 6. Уровень баков следует за отбором
{
  const s = T.create();
  const low = { feed: DESIGN.feed, steam_t_h: 1.39, pumpOn: true, outFraction: 0.2 };
  const l0 = s.vessels['TK-11102'].level;
  for (let i = 0; i < 3600; i++) s.step(1, low);
  ok('малый отбор — бак наполняется', s.vessels['TK-11102'].level > l0,
    Math.round(l0) + ' → ' + Math.round(s.vessels['TK-11102'].level) + ' мм');
}

console.log('');
console.log('теплообмен через поверхность нагрева');
function steady(steam, sec) {
  const m = T.create();
  for (let i = 0; i < sec; i++) {
    m.step(1, { feed: { 'TK-11101A': 10.2, 'TK-11101B': 10.2 }, steam_t_h: steam, pumpOn: true, outFraction: 0.55 });
  }
  return m.vessels['TK-11101A'];
}
const vDesign = steady(1.39, 12000);
ok('проектный пар держит 145 °C по поверхности', Math.abs(vDesign.temp - 145) < 1.5, vDesign.temp.toFixed(1) + ' °C');
ok('у поверхности есть запас', vDesign.qTransfer > 5 * vDesign.duty,
  'подведено ' + vDesign.duty.toFixed(0) + ' из ' + vDesign.qTransfer.toFixed(0) + ' кВт');
const vOver = steady(3, 12000);
ok('избыток пара не перегревает ванну', Math.abs(vOver.temp - 145) < 1.5, vOver.temp.toFixed(1) + ' °C');
ok('мощность ограничена поверхностью', vOver.duty <= vOver.qTransfer + 3,
  vOver.duty.toFixed(0) + ' ≤ ' + vOver.qTransfer.toFixed(0) + ' кВт');

console.log('ускорение времени в двойнике: ×' + T.TIME_SCALE);
if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Тепловой баланс работает.');
