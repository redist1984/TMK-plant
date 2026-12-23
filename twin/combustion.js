'use strict';
/*
 * Модель отделения 112 для «Схем» — сжигание серы и конверсия SO₂.
 *
 * Своей физики здесь больше нет. Раньше модуль считал по-своему: воздух —
 * стехиометрия + 15 % (≈ 78 900 нм³/ч вместо 130 220 по PFD), печь — с
 * подогнанным коэффициентом 0,72 (1206 °C), слои конвертера — «температура
 * после котла минус 15 / 120 / 210 К», а подача серы «колебалась» синусом ±4 %.
 * Ничего из этого нет в проекте.
 *
 * Теперь значения приборов берутся из модели линии, общей с «Двойником»:
 *   process/live.js → twin/plant.js (кислотный контур, обвод котла, инерция входа
 *   1-го слоя) → twin/model.js (стехиометрия, равновесие слоёв) → twin/temps.js
 *   (печь и слои из тепла реакций) → twin/heat.js (пар).
 * Связь «тег прибора → поток PFD» — twin/points.js, по описаниям таблицы DCS.
 * На проектной точке модель воспроизводит PFD WZ-POT-262 (лист 1, потоки 3–24).
 *
 * Модуль работает и в Node, и в браузере (обёртка IIFE, наружу — self.TwinCombustion).
 */
(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const Live = isNode ? require('../process/live.js') : self.ProcessLive;
  const Points = isNode ? require('./points.js') : self.TwinPoints;
  const Drum = isNode ? require('./drum.js') : self.TwinDrum;

  function pfdData() {
    if (isNode) {
      const fs = require('fs'), vm = require('vm'), path = require('path');
      const ctx = { window: {} };
      vm.createContext(ctx);
      vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'pfd', 'pfd-data.js'), 'utf8'), ctx);
      return ctx.window.TMK_PFD;
    }
    return self.TMK_PFD;
  }

  /** Общая модель линии: 112 и 113 на сводной схеме должны видеть одно и то же. */
  function makeLine() {
    return Live.create(pfdData());
  }

  /*
   * Действия оператора на «Схемах» — общие для всех отделений, которые смотрят
   * на одну линию (сводная схема 112 + 113): кто бы ни остановил воздуходувку,
   * останавливается вся линия.
   *   air    — воздуходувка BO-11301: нет воздуха — нет горения (блокировка);
   *   guns   — распылители серы SM-11201A/B/C: по регламенту (перечень оборудования)
   *            «4 шт. (3 рабочих + 1 резервный)», Q = 4 м³/ч каждый. Работают
   *            параллельно; серы в печь не больше, чем пропускают работающие:
   *            n × 4 м³/ч × плотность серы PFD (поток 50). Три дают 21,5 т/ч при
   *            проектных 20,48 т/ч, два — 14,3 т/ч. Четвёртый (резервный) в таблице
   *            DCS своего тега не имеет — на схемах его нет;
   *   demand — задание по сере, т/ч;
   *   leak   — учебная течь кислотного холодильника (сторожевой pH).
   * Насосы кислоты PP-11301…PP-11304 — прямо в модели кислотного контура (line.ctl.pumps).
   */
  const GUNS = ['SM-11201A', 'SM-11201B', 'SM-11201C'];
  function ops(line) {
    if (!line.__ops) {
      line.__ops = { air: true, airK: 1, guns: { 'SM-11201A': true, 'SM-11201B': true, 'SM-11201C': true },
        demand: line.DES.sulfur_t_h, leak: false,
        // питательных насосов два, производительности одного хватает (115 м³/ч, регламент, стр. 208): B — резерв
        other: { 'PP-114.101B': false, 'PP-11305B': false, 'SM-11202': false, 'SM-11203': false }, drum: Drum.create(), deaer: Drum.createDeaerator() };
    }
    return line.__ops;
  }
  function sulfurOn(line) {
    const s = ops(line);
    return s.air && GUNS.some((g) => s.guns[g]);
  }
  /** Барабан котла: расход — пар и продувка модели линии, приход — работающие питательные насосы. */
  function stepDrum(line, dt) {
    const s = ops(line), h = line.heat();
    const X = line.ctl.fault, wear = (t) => 1 - (X.q[t] || 0);
    // изношенный насос идёт за долю насоса; течь труб котла и экономайзера забирает воду и после останова
    const feed = ['PP-114.101A', 'PP-114.101B'].filter((t) => s.other[t] !== false).reduce((a, t) => a + wear(t), 0);
    s.drum.step(dt, { out_t_h: (h && !h.stopped ? h.feedwater_t_h - (line.plant.state.net.spray || 0) : 0) + X.boil + X.eco,
      pumps: feed });
    // питательные насосы стоят — из деаэратора воду не берут
    s.deaer.step(dt, { out_t_h: feed && h && !h.stopped ? Math.min(h.feedwater_t_h + X.boil + X.eco, feedCap(feed)) : 0,
      pumps: ['PP-11305A', 'PP-11305B'].filter((t) => s.other[t] !== false).length });
  }
  const feedCap = (n) => n * Drum.DESIGN.pump_m3h * Drum.DESIGN.rho_feed / 1000;      // т/ч, n — насосов в работе
  /*
   * Засор газового тракта (twin/faults.js): воздуходувка держит проектный перепад тракта HEAD (−5,5 → 48,5 кПа, PFD, потоки 3 и 4),
   * потери растут по квадрату расхода, поэтому лишнее сопротивление r уменьшает расход в √(1 + r / HEAD) раз. Кривой
   * воздуходувки в документах нет: на деле напор при меньшем расходе немного вырастет.
   */
  const HEAD = 54;
  const airPart = (line) => 1 / Math.sqrt(1 + line.ctl.fault.res.reduce((a, f) => a + f.r, 0) / HEAD);
  const GUN_Q_M3H = 4;                     // м³/ч на распылитель, регламент
  function gunCap(line) {
    const s = ops(line);
    const n = GUNS.filter((g) => s.guns[g]).length;
    const d = line.graph.streams.get('50').design;
    const rho = d && d.rho ? d.rho : 1792;  // кг/м³, PFD поток 50
    return (n * GUN_Q_M3H * rho) / 1000 * (1 - (s.nozzle || 0));     // т/ч; nozzle — забитая доля сечения форсунок
  }
  function apply(line) {
    const s = ops(line);
    line.feed.state.demand_t_h = sulfurOn(line) ? Math.min(s.demand, gunCap(line)) : 0;
    line.ctl.air_excess = s.air ? s.airK * airPart(line) : 0;
    for (const b of ['SM-11202', 'SM-11203']) line.ctl.burner[b] = s.other[b] === true;      // пусковые горелки, twin/warm.js
    line.ctl.feedWater = ['PP-114.101A', 'PP-114.101B'].some((t) => s.other[t] !== false);
    const worn = line.ctl.fault.q, going = ['PP-114.101A', 'PP-114.101B'].filter((t) => s.other[t] !== false);
    line.ctl.fault.feedCap = going.some((t) => worn[t]) ? feedCap(going.reduce((a, t) => a + 1 - (worn[t] || 0), 0)) : null;
    line.ctl.deminWater = ['PP-11305A', 'PP-11305B'].some((t) => s.other[t] !== false);
  }
  /** Пуск/останов по тегу аппарата. Возвращает true, если тег известен модели. */
  function setRunning(line, tag, v) {
    const s = ops(line), on = !!v;
    if (tag === 'BO-11301' || tag === 'air' || tag === 'blow') s.air = on;
    else if (tag === 'FU-11201' || tag === 'furnace' || tag === 'sulfur') GUNS.forEach((g) => { s.guns[g] = on; });
    else if (GUNS.indexOf(tag) >= 0) s.guns[tag] = on;
    else if (tag in line.ctl.pumps) line.ctl.pumps[tag] = on;
    else if (tag === 'pumps') Object.keys(line.ctl.pumps).forEach((k) => { line.ctl.pumps[k] = on; });
    // прочие механизмы (пусковой вентилятор, узел газа, насос отработанной кислоты…)
    // в модели линии не участвуют: запоминаем только состояние для показа
    else s.other[tag] = on;
    apply(line);
  }
  function isRunning(line, tag) {
    const s = ops(line);
    if (tag == null) return sulfurOn(line);
    if (tag === 'BO-11301' || tag === 'air' || tag === 'blow') return s.air;
    if (tag === 'FU-11201' || tag === 'furnace' || tag === 'sulfur') return sulfurOn(line);
    if (GUNS.indexOf(tag) >= 0) return s.air && s.guns[tag];
    if (tag in line.ctl.pumps) return !!line.ctl.pumps[tag];
    if (tag === 'pumps') return Object.keys(line.ctl.pumps).every((k) => line.ctl.pumps[k]);
    return s.other[tag] !== false;
  }

  /** Значение по ключу схемы: 'tag:<прибор>' или 'pfd:<поток>:<величина>' */
  function getter(line, pts) {
    const DES = line.DES.sulfur_t_h;
    return function get(key) {
      if (typeof key !== 'string') return null;
      if (key.indexOf('tag:') === 0) return pts.get(key.slice(4));
      if (key.indexOf('pfd:') === 0) {
        const [, id, q] = key.split(':');
        return pts.stream(+id, q);
      }
      if (key.indexOf('level:') === 0) return pts.get(key.slice(6));     // колонка уровня в аппарате
      if (key === 'load') return line.ctl.sulfur_t_h / DES;
      if (key === 'sulfur') return line.ctl.sulfur_t_h;
      // положение клапанов и прочее, чего нет в документах, — «—», а не выдуманные 60 %
      return null;
    };
  }

  /**
   * Модель отделения на общей линии.
   * @param {object} [opt] { line } — общий экземпляр ProcessLive. Кто линию создал,
   *   тот её и шагает: на сводной схеме 113 получает линию от 112 и время не двигает,
   *   иначе часы шли бы вдвое быстрее.
   */
  function create(opt) {
    const o = opt || {};
    const own = !o.line;
    const line = o.line || makeLine();
    const pts = Points.create(line, { leak: (tag) => ops(line).leak || line.ctl.fault.leak[tag] || 0, drum: () => ops(line).drum.level(), deaer: () => ops(line).deaer.level() });
    apply(line);
    return {
      line,
      get: getter(line, pts),
      read: (tag) => pts.read(tag),
      /** Шаг модельного времени, с. Без «колебаний»: в установившемся режиме
       *  показания стоят и меняются от действий оператора и инерции аппаратов. */
      step(dt) {
        apply(line);
        if (own) { const d = dt == null ? 1 : dt; line.step(d); stepDrum(line, d); }
      },
      time: () => line.plant.state.t,
      /** Тревоги модели линии (выброс, конверсия, уровни, склад серы) */
      alarms: () => line.activeAlarms(),
      setSulfur(v) { ops(line).demand = Math.max(0, v); apply(line); },
      /** Расход воздуха воздуходувки к проектному (PFD, поток 4): 1 — проект; при пуске — 48 000 м³/ч, 0,37, при остывании — 35 000 м³/ч (регламент, стр. 170 и 163) */
      setAir(k) { ops(line).airK = Math.min(1.3, Math.max(0.1, +k || 1)); apply(line); },
      air: () => ops(line).airK,
      sulfur() { return line.ctl.sulfur_t_h; },
      setRunning: (tag, v) => setRunning(line, tag, v),
      isRunning: (tag) => isRunning(line, tag),
      setDrumLevel(v) { ops(line).drum.setLevel(v); },
      setDeaerLevel(v) { ops(line).deaer.setLevel(v); },
      setLeak(v) { ops(line).leak = !!v; },
      isLeaking() { return !!ops(line).leak; },
    };
  }

  const API = { create, makeLine, ops };
  if (isNode) module.exports = API;
  else self.TwinCombustion = API;
})();
