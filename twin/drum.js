'use strict';
/*
 * Уровень воды в барабане котла-утилизатора EX-11201 (LT-11401A~C, мм от нормального уровня).
 *
 * Баланс воды: приход — питательные насосы PP-114.101A/B, расход — пар и продувка котла.
 *   - барабан Ø1,96 × 9,55 м — чертежи 3147-5G112-07 (разрез B-B), 3147-5R114-14; зеркало воды около
 *     оси берём прямоугольником D × L (днища не учитываем);
 *   - ноль — середина шкалы: LT-11401A/C по перечню КИП 0…4,6 кПа (0…600 мм), уставки DCS
 *     +75 / +50 / −75 мм отсчитаны от неё;
 *   - насос 115 м³/ч (регламент, стр. 208), один рабочий, второй резервный;
 *   - плотности воды — IAPWS-IF97: 746 кг/м³ на линии насыщения при 6,6 МПа изб. (PFD поток 109),
 *     931 кг/м³ при 135 °C (вода из деаэратора).
 * Допущение: пока насос идёт, регулятор LV-11401 держит ноль без ошибки (настроек регулятора в
 * документах нет). Набухание уровня при сбросе давления не считается. Аварийный слив HV-11401
 * уровень не меняет: расхода слива в документах нет.
 *
 * Бак деаэратора DA-114.101 (LT-114.151A,B, 0…1600 мм) — тот же баланс: приход — насосы обессоленной воды PP-11305A/B,
 * расход — питательная вода котла.
 *   - бак Ø2,2 × 10 м, отборы уровнемера на 800 мм выше и ниже оси — HD25LD003-40 (docs_pdf/R114-deaerator-HD25LD003-40.pdf);
 *   - 100 т/ч — производительность деаэратора (регламент, стр. 207).
 * Решение по расхождению (22.12.2026, владелец поручил решать с пояснением): рабочий уровень — 800 мм, середина шкалы.
 * Это в норме регламента 30–75 % и ниже 950 мм, где блокировка D-LEVEL открывает слив. На чертеже бака нормальный уровень
 * выше — 1200 мм (низкий 1000, высокий 1300): с ним слив стоял бы открытым всегда. Уставку 950 не меняем — это логическая
 * схема проекта; технологу стоит поднять её до «очень высокого» уровня чертежа, 1400 мм.
 *
 * Модуль работает и в Node, и в браузере (self.TwinDrum).
 */
(function () {
  const DESIGN = {
    D_m: 1.96, L_m: 9.55,      // барабан, 3147-5R114-14
    pump_m3h: 115,             // PP-114.101A/B, регламент, стр. 208
    rho_drum: 746, rho_feed: 931,
    span_mm: 300,              // ± полшкалы LT-11401: 0…600 мм
  };
  const DEAER = { D_m: 2.2, L_m: 10, cap_t_h: 100, rho: 931, sp: 800, hi: 1600, tank: 'DA-114.101' };
  const AREA = DESIGN.D_m * DESIGN.L_m;

  function create() {
    const st = { level: 0 };
    return {
      /**
       * @param {number} dt_s модельный шаг, с
       * @param {object} q { out_t_h — пар и продувка, т/ч; pumps — сколько питательных насосов идёт }
       */
      step(dt_s, q) {
        const mmPerT = 1e6 / (DESIGN.rho_drum * AREA);                 // 1 т воды → мм уровня
        const h = Math.max(0, dt_s) / 3600;
        const out = Math.max(0, q.out_t_h || 0);
        const cap = Math.max(0, q.pumps || 0) * DESIGN.pump_m3h * DESIGN.rho_feed / 1000;
        // регулятор берёт столько, чтобы закрыть расход и вернуть уровень к нулю, но не больше насоса
        const want = h > 0 ? out - st.level / mmPerT / h : 0;
        const inn = Math.min(cap, Math.max(0, want));
        // прибор не показывает ниже и выше своей шкалы
        st.level = Math.max(-DESIGN.span_mm, Math.min(DESIGN.span_mm, st.level + (inn - out) * h * mmPerT));
        return st.level;
      },
      level: () => st.level,
      setLevel(v) { st.level = Math.max(-DESIGN.span_mm, Math.min(DESIGN.span_mm, +v || 0)); },
    };
  }

  /** Бак деаэратора: q { out_t_h — питательная вода, т/ч; pumps — сколько насосов обессоленной воды идёт } */
  function createDeaerator() {
    const d = DEAER, mmPerT = 1e6 / (d.rho * d.D_m * d.L_m);
    const st = { level: d.sp };
    return {
      step(dt_s, q) {
        const h = Math.max(0, dt_s) / 3600, out = Math.max(0, q.out_t_h || 0);
        const want = h > 0 ? out + (d.sp - st.level) / mmPerT / h : 0;
        const inn = q.pumps > 0 ? Math.min(d.cap_t_h, Math.max(0, want)) : 0;
        st.level = Math.max(0, Math.min(d.hi, st.level + (inn - out) * h * mmPerT));
        return st.level;
      },
      level: () => st.level,
      setLevel(v) { st.level = Math.max(0, Math.min(d.hi, +v || 0)); },
    };
  }

  const API = { create, createDeaerator, DESIGN, DEAER, AREA };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinDrum = API;
})();
