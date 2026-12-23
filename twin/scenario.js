'use strict';
/*
 * Проигрывание последствий.
 *
 * Оператор выбирает воздействие, мы прогоняем модель вперёд на заданное время
 * и отвечаем: что произойдёт с процессом, что выйдет за уставки и чем это
 * кончится. Считается тем же расчётом, что и основной двойник, поэтому
 * расхождений с вкладкой «Двойник» быть не может.
 *
 * Сценарий ничего не меняет в живом состоянии: это отдельный прогон.
 */

const TANK = (typeof module !== 'undefined' && module.exports)
  ? require('./tank.js')
  : self.TwinTank;

// Воздействия, которые можно проиграть
const ACTIONS = [
  { id: 'valve-close', title: 'Прикрыть клапан серы до 40 %', apply: (c) => ({ ...c, sulfur: 0.4 * 32 }) },
  { id: 'valve-open', title: 'Открыть клапан серы полностью', apply: (c) => ({ ...c, sulfur: 32 }) },
  { id: 'air-down', title: 'Снизить избыток воздуха до 80 %', apply: (c) => ({ ...c, air: 0.8 }) },
  { id: 'air-up', title: 'Поднять избыток воздуха до 120 %', apply: (c) => ({ ...c, air: 1.2 }) },
  { id: 'stop-sulfur', title: 'Прекратить подачу серы', apply: (c) => ({ ...c, sulfur: 0 }) },
];

/**
 * @param {object} o
 *   base     — текущие управления {sulfur, air}
 *   actionId — что делаем
 *   minutes  — на сколько вперёд смотрим
 *   solve    — функция расчёта модели
 *   nominal  — номинальный расход серы, т/ч
 *   level    — начальный уровень в чане, мм
 * @returns {object} ряд значений, события, вывод
 */
function run(o) {
  const action = ACTIONS.find((a) => a.id === o.actionId) || ACTIONS[0];
  const minutes = Math.max(1, Math.min(240, o.minutes || 30));
  const NOM = o.nominal || 20.48;
  const stepSec = 10;                     // шаг проигрывания, секунд
  const total = Math.round((minutes * 60) / stepSec);

  const baseCtrl = { ...(o.base || { sulfur: NOM, air: 1 }) };
  const ctrl = action.apply(baseCtrl);
  let level = o.level != null ? o.level : 1500;
  const LEVEL_LL = 500, LEVEL_H = 2200;

  // Первая точка — исходный режим, дальше действует воздействие.
  // Так видно, что именно изменилось.
  const series = [];
  const events = [];
  let firstBad = null;

  for (let i = 0; i <= total; i++) {
    const t = i * stepSec;
    const active = i === 0 ? baseCtrl : ctrl;

    // Модель не считает ниже 10 % нагрузки, поэтому полную остановку подачи
    // обрабатываем отдельно: горение прекращается, кислота не образуется.
    const off = active.sulfur <= 0;
    let acid = 0, conv = null, so2 = 0;
    if (!off) {
      const p = o.solve({ load: active.sulfur / NOM, air_excess: active.air });
      acid = p && p.acid ? p.acid.product_t_h : null;
      conv = p ? p.conversion : null;
      so2 = p && p.stack ? p.stack.so2_mg : null;
    }

    // Плавление не менялось, меняется только расход на горелку,
    // поэтому уровень в чане растёт при прикрытии клапана.
    const lv = TANK.step({ level, area_m2: TANK.DEFAULT.area_m2, LL: LEVEL_LL, H: LEVEL_H },
      { qIn_t_h: baseCtrl.sulfur, qOut_t_h: active.sulfur }, stepSec / 60);
    level = lv.level;

    series.push({ t, acid, conv, so2, level });

    // события: что вышло за уставки
    if (so2 != null && so2 > 300 && !events.some((e) => e.id === 'so2')) {
      events.push({ id: 'so2', t, text: 'SO₂ в трубе выше 300 мг/нм³: ' + Math.round(so2) });
      if (!firstBad) firstBad = { t, text: 'выброс SO₂' };
    }
    if (conv != null && conv < 99.8 && !events.some((e) => e.id === 'conv')) {
      events.push({ id: 'conv', t, text: 'Конверсия ниже 99,8 %: ' + conv + ' %' });
      if (!firstBad) firstBad = { t, text: 'конверсия ниже нормы' };
    }
    if (lv.status === 'low' && !events.some((e) => e.id === 'low')) {
      events.push({ id: 'low', t, text: 'Уровень в чане ниже LL 500 мм' });
      if (!firstBad) firstBad = { t, text: 'сухой ход насосов' };
    }
    if (lv.status === 'high' && !events.some((e) => e.id === 'high')) {
      events.push({ id: 'high', t, text: 'Уровень в чане выше H 2200 мм' });
    }
  }

  const first = series[0];               // исходный режим
  const last = series[series.length - 1];
  const dAcid = last.acid != null && first.acid != null ? last.acid - first.acid : null;
  const dSo2 = last.so2 != null && first.so2 != null ? last.so2 - first.so2 : null;

  return {
    action,
    minutes,
    series,
    events,
    firstBad,
    delta: { acid: round(dAcid, 2), so2: round(dSo2, 0) },
    final: last,
    verdict: verdict(action, first, last, events, firstBad),
  };
}

function verdict(action, first, last, events, firstBad) {
  const acid = last.acid != null ? round(last.acid, 1) : null;
  const was = first.acid != null ? round(first.acid, 1) : null;
  const parts = [];
  if (acid === 0) {
    parts.push('Подача серы прекращена — горение останавливается, кислота не образуется.');
  } else if (acid != null && was != null) {
    const d = round(acid - was, 1);
    parts.push('Кислота ' + (d === 0 ? 'не изменится' : (d > 0 ? 'вырастет до ' : 'упадёт до ') + acid + ' т/ч')
      + ' (было ' + was + ').');
  }
  if (firstBad) {
    parts.push('Через ' + fmtTime(firstBad.t) + ' — ' + firstBad.text + '.');
  } else if (events.length === 0) {
    parts.push('Ни одна уставка не нарушится.');
  }
  if (events.length > 1) parts.push('Всего событий: ' + events.length + '.');
  return parts.join(' ');
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return m > 0 ? m + ' мин' + (s ? ' ' + s + ' с' : '') : s + ' с';
}

function round(v, d) {
  if (v == null || !isFinite(v)) return null;
  const k = 10 ** d;
  return Math.round(v * k) / k;
}

const API = { run, ACTIONS, round };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TwinScenario = API;
