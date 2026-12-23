'use strict';
/*
 * Проверки обогрева серы паром 0,5 МПа.
 * Смысл: обогрев держит 135…145 °C, без пара стоящая сера остывает и густеет,
 * перегрев тоже вреден — вязкость растёт с двух сторон.
 */

const T = require('./tracing.js');

let failed = 0;
const ok = (n, c, e) => {
  if (!c) failed++;
  console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : ''));
};

// 1. Проектный режим: 135…145 °C, вязкость в норме, расход полный
{
  const tr = T.create({ temp: 140 });
  for (let i = 0; i < 3600; i++) tr.step(1, { steam_t_h: 1.93, sulfur_t_h: 20.48 });
  ok('температура держится 135…145 °C (регламент)', tr.temp() > 135 && tr.temp() < 145, tr.temp().toFixed(1) + ' °C');
  ok('вязкость в норме', tr.visc() < 1.2, tr.visc().toFixed(2));
  ok('расход не ограничен', tr.flowFactor() > 0.9, tr.flowFactor().toFixed(2));
}

// 2. Пар отключён: текущая сера горячая и лишь подстывает, а стоящая застывает
{
  const tr = T.create({ temp: 140 });
  for (let i = 0; i < 7200; i++) tr.step(1, { steam_t_h: 0, sulfur_t_h: 20.48 });
  ok('без пара текущая сера не горячее бака и не застыла', tr.temp() < 145 && tr.temp() > 119, tr.temp().toFixed(1) + ' °C');
  for (let i = 0; i < 7200; i++) tr.step(1, { steam_t_h: 0, sulfur_t_h: 0 });
  ok('без пара и потока труба остывает', tr.temp() < 130, tr.temp().toFixed(1) + ' °C');
  ok('вязкость растёт', tr.visc() > 1.5, tr.visc().toFixed(2));
  ok('расход падает', tr.flowFactor() < 0.8, tr.flowFactor().toFixed(2));
}

// 3. Перегрев: вязкость снова растёт (выше 160 °C)
{
  const a = T.viscosity(150);
  const b = T.viscosity(175);
  ok('перегрев увеличивает вязкость', b > a * 2, a.toFixed(2) + ' → ' + b.toFixed(2));
}

// 4. Минимум вязкости около 148 °C
{
  const left = T.viscosity(130);
  const mid = T.viscosity(148);
  const right = T.viscosity(165);
  ok('вязкость минимальна в рабочей зоне', mid < left && mid < right,
    [left, mid, right].map((x) => x.toFixed(2)).join(' / '));
}

// 5. Вязкость не бывает меньше 1
{
  ok('вязкость не ниже единицы', T.viscosity(148) >= 1, T.viscosity(148).toFixed(3));
}

console.log('');
if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('Обогрев серы работает.');
