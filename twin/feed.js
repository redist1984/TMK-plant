'use strict';
// IIFE: файл подключается и как модуль Node, и как обычный <script>.
(function () {
/*
 * Подача серы на печь: плавление (111) → резервуар жидкой серы VE-12201 (122)
 * → насос PP-12201 → горелка.
 *
 * Раньше расход серы на горение был ползунком, никак не связанным с тем, что
 * приходит с плавления. Здесь это материальный баланс склада:
 *
 *     dM/dt = приход расплава − расход на горелку      (т)
 *
 * Склад большой (3052 м³ ≈ 5 500 т, это 270 ч работы на проектной нагрузке),
 * поэтому остановка плавления не сказывается на кислоте сразу: линия живёт на
 * запасе, пока он не кончится. Это и есть физика, а не «выключатель».
 *
 * Расход на горелку = заданию насоса, пока в складе есть сера. Когда запас
 * кончился, горелка получает только то, что приходит с плавления.
 * Переполнение: плавильня сбрасывает подачу ровно до расхода (избыток некуда
 * девать), а не накапливает сверх ёмкости.
 *
 * Что взято из документов: объём 3052 м³ (схема потоков, VE-12201), плотность
 * жидкой серы 1800 кг/м³ (twin/thermal.js), проектный расход 20,48 т/ч, расход
 * пара на плавление — из twin/melt.js.
 * Допущения: начальное заполнение 60 %, предел низкого уровня 10 %, высокого
 * 95 %. Кривой насоса PP-12201 в документах нет: подача равна заданию.
 *
 * Модуль ничего не знает про DOM.
 */

const isNode = typeof module !== 'undefined' && module.exports;
const Melt = isNode ? require('./melt.js') : self.TwinMelt;

const VOLUME_M3 = 3052;
const RHO_T_M3 = 1.8;
const CAP_T = VOLUME_M3 * RHO_T_M3;          // 5 493,6 т
const DESIGN_T_H = 20.48;
const LOW = 0.10, HIGH = 0.95, START = 0.60;

const ASSUMPTIONS = [
  { id: 'F1', text: 'VE-12201 принят как один резервуар 3052 м³ (по схеме потоков); полезный объём равен полному.' },
  { id: 'F2', text: 'Начальное заполнение склада 60 %, низкий уровень 10 %, высокий 95 % — типовые, не из паспорта.' },
  { id: 'F3', text: 'Кривой насоса PP-12201 нет: подача на горелку равна заданию, пока в складе есть сера.' },
  { id: 'F4', text: 'Плавильня показана источником с заданным расходом; бани, фильтры и пар 0,8 МПа считаются на вкладке «Схемы».' },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function create(opt) {
  const o = opt || {};
  const S = {
    inv_t: CAP_T * (o.fill != null ? o.fill : START),   // запас, т
    melt_t_h: DESIGN_T_H,                               // приход с плавления (задание)
    demand_t_h: DESIGN_T_H,                             // задание насоса на горелку
    inflow_t_h: DESIGN_T_H,                             // фактический приход (с учётом переполнения)
    flow_t_h: DESIGN_T_H,                               // фактический расход на горелку
    t: 0,
  };

  /** Шаг баланса, dtSec — модельные секунды. Внутри режем на куски по 60 с. */
  function step(dtSec) {
    let left = Math.max(0, dtSec);
    while (left > 1e-9) {
      const h = Math.min(left, 60);
      const dtH = h / 3600;
      // приход: плавильня не может отдать больше, чем влезает в склад
      const room = Math.max(0, CAP_T * HIGH - S.inv_t);
      const inflow = Math.max(0, S.melt_t_h);
      S.inflow_t_h = S.inv_t >= CAP_T * HIGH ? Math.min(inflow, S.flow_t_h) : Math.min(inflow, room / dtH + S.demand_t_h);
      // расход: по заданию, пока есть запас; иначе только то, что приходит
      const want = Math.max(0, S.demand_t_h);
      const avail = S.inv_t / dtH + S.inflow_t_h;          // что можно отдать за шаг, т/ч
      S.flow_t_h = Math.min(want, avail);
      S.inv_t = clamp(S.inv_t + (S.inflow_t_h - S.flow_t_h) * dtH, 0, CAP_T);
      S.t += h;
      left -= h;
    }
    return S;
  }
  // начальное согласование расхода с заданием (без смещения времени)
  S.flow_t_h = Math.min(S.demand_t_h, S.inv_t > 0 ? S.demand_t_h : S.melt_t_h);

  const level = () => S.inv_t / CAP_T;
  return {
    state: S, step, level,
    levelPct: () => level() * 100,
    /** Часы до опустошения при текущем балансе; null, если запас не убывает. */
    hoursLeft() {
      const net = S.flow_t_h - S.inflow_t_h;
      return net > 1e-6 ? S.inv_t / net : null;
    },
    /** Расход пара 0,8 МПа на текущую подачу плавления, т/ч (из twin/melt.js). */
    steam08() {
      if (!Melt || S.inflow_t_h <= 0) return 0;
      const m = Melt.solve({ sulfur_t_h: S.inflow_t_h, ashFeed: 120 });
      return m.steam08_t_h;
    },
    setFill(f) { S.inv_t = CAP_T * clamp(f, 0, 1); },
    LOW, HIGH,
  };
}

const API = { create, ASSUMPTIONS, CAP_T, VOLUME_M3, RHO_T_M3, DESIGN_T_H, LOW, HIGH };
if (isNode) module.exports = API;
else self.TwinFeed = API;
})();
