'use strict';
/*
 * Модель отделения 136 — компрессорная: воздух КИП и технологический воздух.
 *
 * Источники:
 *   - компрессор LV-90GA: 17,1 м³/мин, 0,7 МПа изб., двигатель 90 кВт — регламент, стр. 228; заводские
 *     испытания обеих машин — 17,14 и 17,11 м³/мин, ток 149 и 147 А из 154 (папка поставщика, отчёт 4);
 *   - один рабочий, второй резервный; расход 5 Нм³/мин на технологию и 10 на приборы — регламент, п. 4.2.14;
 *   - нагрузка при 0,65 МПа, холостой ход при 0,80 МПа, останов после 600 с холостого хода, пуск снова ниже
 *     0,65 — заводские уставки контроллера (LOAD P / UNLOAD P / STANDBY DELAY, руководство Langair, стр. 12);
 *   - ресиверы VE-13601 6 м³ (технология) и VE-13602 10 м³ (приборы) — регламент, стр. 228;
 *   - объём трубопроводов: 3D-модель проектировщика (Navisworks, 19.08.2026), длины труб линий IA — 641 м, CA — 535 м;
 *     внутренние диаметры — по таблице трубопроводов 3147-5G116-18 (89×4, 57×3, 57×3,5 …): 1,72 и 0,82 м³;
 *   - потеря давления на осушителе 0,03 МПа — руководство осушителя.
 * По P&ID 3147-5G136-03 VE-13601 стоит на ветке до осушителей, VE-13602 — после них.
 *
 * Допущения:
 *   A1 — всасывание при 20 °C (условия испытаний JB/T 6430): 17,1 м³/мин = 15,9 Нм³/мин;
 *   A2 — продувка осушителей (≤ 15 %) входит в расход приборов: регламент делит весь воздух компрессора на 5 и 10;
 *   A3 — потери на фильтрах не считаются (в документах нет), обратные клапаны держат воздух в ресиверах;
 *   A4 — автоматического ввода резерва в документах нет: второй компрессор пускает оператор;
 *   A5 — мощность под нагрузкой — изотермическая работа / 0,65 (КПД типовой). Выходит 85 кВт, по току испытаний
 *        около 87. Мощность холостого хода в документах не дана — «нет данных».
 *   A6 — импульсных трубок к клапанам и разводки IA-122xx в 3D-модели нет, их объём не входит.
 *
 * Модуль работает и в Node, и в браузере (self.TwinAir).
 */
(function () {
  const P0 = 0.101325;                       // МПа, нормальное давление (Нм³ приведены к нему)
  const DESIGN = {
    v_m3min: 17.1, tIn: 20,                  // по условиям всасывания
    q: 17.1 * 60 * 273.15 / 293.15,          // Нм³/ч, один компрессор
    p0: P0, p: 0.7, eta: 0.65,
    load: 0.65, unload: 0.80, standby_s: 600,
    useTech: 5 * 60, useInstr: 10 * 60,      // Нм³/ч
    tank1: 6, tank2: 10,                     // м³, ресиверы VE-13601 и VE-13602
    pipeCA: 0.82, pipeIA: 1.72,              // м³, трубопроводы технологического воздуха и воздуха КИП
    dropDryer: 0.03,                         // МПа
  };
  DESIGN.v1 = DESIGN.tank1 + DESIGN.pipeCA;   // до осушителей и сеть технологического воздуха
  DESIGN.v2 = DESIGN.tank2 + DESIGN.pipeIA;   // после осушителей и магистраль до приборов
  const TAGS = ['CO-13601A', 'CO-13601B'];

  function create(opt) {
    const o = opt || {};
    const st = {
      on: { 'CO-13601A': o.running !== false, 'CO-13601B': false },   // включён оператором
      leak: 0, loaded: true, idle: 0, standby: false,
      p1: DESIGN.p, p2: DESIGN.p - DESIGN.dropDryer,
    };
    const units = () => TAGS.filter((t) => st.on[t]).length;

    function solve() {
      const n = units(), work = n > 0 && st.loaded;
      const q = work ? DESIGN.q * n : 0;
      const power = n === 0 || st.standby ? 0
        : !work ? null
          : q / 3600 * P0 * Math.log((st.p1 + P0) / P0) / DESIGN.eta;           // МВт
      return { units: n, q, power, p: st.p1, pLine: st.p2, loaded: work };
    }

    /** Нм³, ушедшие из ресивера, → МПа */
    const dp = (nm3, v) => nm3 * P0 / v;

    function step(dt_s) {
      let left = Math.max(0, dt_s == null ? 1 : dt_s);
      while (left > 0) {
        const dt = Math.min(left, 5), h = dt / 3600;
        left -= dt;
        if (st.loaded && st.p1 >= DESIGN.unload) { st.loaded = false; st.idle = 0; }
        else if (!st.loaded && st.p1 <= DESIGN.load) { st.loaded = true; st.standby = false; }
        if (!st.loaded) { st.idle += dt; if (st.idle >= DESIGN.standby_s) st.standby = true; }
        // приход — в узел до осушителей; оттуда — технология и, через осушители, приборы
        st.p1 += dp(solve().q * h - DESIGN.useTech * h, DESIGN.v1);
        // утечка (twin/faults.js) идёт за абсолютным давлением магистрали: через отверстие при критическом истечении
        st.p2 -= dp((DESIGN.useInstr + st.leak * (st.p2 + P0) / (DESIGN.p + P0)) * h, DESIGN.v2);
        const over = st.p1 - DESIGN.dropDryer - st.p2;                          // перепад, лишний к потере
        if (over > 0) {
          const nm3 = over / P0 / (1 / DESIGN.v1 + 1 / DESIGN.v2);
          st.p1 -= dp(nm3, DESIGN.v1); st.p2 += dp(nm3, DESIGN.v2);
        }
        st.p1 = Math.max(0, st.p1); st.p2 = Math.max(0, st.p2);
      }
    }

    function get(key) {
      const r = solve();
      const map = {
        'tag:PT-13601': r.p, 'tag:PT-13602': r.pLine,
        'p:line': r.pLine, 'p:net': r.p, 'f:air': r.q, 'n:power': r.power, 'm:comp': r.units,
      };
      return map[key] != null ? map[key] : null;
    }

    return {
      get, step, solve,
      /** Утечка из магистрали воздуха КИП, Нм³/ч при 0,7 МПа */
      setLeak(q) { st.leak = Math.max(0, +q || 0); },
      /** Компрессор: true/false; чужой тег — null */
      isRunning: (t) => (t in st.on ? st.on[t] : null),
      setRunning(t, v) { if (t in st.on) st.on[t] = !!v; },
      units,
    };
  }

  const API = { create, DESIGN };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinAir = API;
})();
