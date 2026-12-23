'use strict';
/*
 * Тепловые запасы отделения 112: кладка печи FU-11201, катализатор RE-11201 по слоям, вода и металл котла EX-11201; пусковые
 * горелки SM-11202 (печь) и SM-11203 с воздухоподогревателем EX-11208 (катализатор). Нужны для пуска, останова и остывания:
 * в установившемся режиме они ничего не меняют, выход печи и слоёв равен адиабатическому (twin/temps.js).
 *
 * Источники:
 *   - печь: футеровка Ø4,37 × 19,02 м, кирпич LZ-65 93 м³, PN-40 40 м³, NG120-0.6 170 м³ — регламент, стр. 191;
 *   - катализатор 43,45 / 45,375 / 52,525 / 64,9 т, марки S108-TM/S101-TM, S101-TM, S101-TM, S108-TM, шары 35,3 м³ — стр. 194;
 *   - котёл: 57,6 м³ воды — модель 3147-5G112-07; горелки 5 и 10 Гкал/ч — перечень оборудования регламента;
 *   - нагрев печи 20 °C/ч до 600 °C, выдержка 2 ч, затем до 900–1000 °C — стр. 169; повторный нагрев 50 °C/ч — стр. 162;
 *   - катализатор 5–10 °C/ч, все слои выше 430 °C, воздух 40 000–45 000 м³/ч — стр. 168–169.
 * Допущения (справочные величины, в документах проекта их нет):
 *   W1 — плотность кирпича LZ-65 2,5, PN-40 2,1 т/м³, NG120-0.6 — 0,6 т/м³ (по марке): вместе 418 т из 562 т веса печи; теплоёмкость
 *        1,05 кДж/(кг·К); теплоизоляция греется наполовину. Газ отдаёт кладке 60 Вт/(м²·К), в основном излучением;
 *   W2 — катализатор 1,0 кДж/(кг·К), шары 1,4 т/м³ и 0,9 кДж/(кг·К); газ выходит с температурой слоя;
 *   W3 — потери стоящего оборудования: печь 160 кВт при 1080 °C (по теплопроводности кладки), конвертер 126 и котёл 50 кВт (150 Вт/м²
 *        изоляции). У работающей печи потери не учтены, как и раньше;
 * Порог зажигания катализатора — twin/converter.js, activity().
 */
(function () {
  const AMB = 36.2;                                        // °C, PFD поток 1
  const M = {                                              // теплоёмкости, кДж/К
    brick: (93 * 2.5 + 40 * 2.1 + 170 * 0.6 / 2) * 1000 * 1.05,
    cat: [43450, 45375, 52525, 64900].map((kg) => kg * 1.0 + 35.3 / 4 * 1400 * 0.9),
    boiler: 57.6 * 850 * 4.5 + 100e3 * 0.5,                // вода и около 100 т металла
  };
  const UA_BRICK = 60 * Math.PI * 4.37 * 19.02 * 3.6;      // кДж/(ч·К)
  const LOSS = { brick: 160 * 3600 / (1080 - AMB), cat: 126 * 3600 / 4 / (430 - AMB), boiler: 50 * 3600 / (283 - AMB) };   // кДж/(ч·К)
  const GCAL = 4.1868e6;                                   // кДж
  const BURNER = { 'SM-11202': 5 * GCAL, 'SM-11203': 10 * GCAL };   // кДж/ч
  const LHV = 35.81e3;                                     // кДж/м³, природный газ — паспорт пускового котла 135
  const CP_AIR = 1.33;                                     // кДж/(нм³·К), воздух 100–700 °C
  const RAMP = { brick: [20, 50], cat: 10, hold: 600, holdH: 2, brickEnd: 1000, catEnd: 440 };
  const AIR = { half: 65110, conv: 42500, min: 14.5 * BURNER['SM-11202'] / LHV };   // нм³/ч: половина PFD; регламент; на горение газа с избытком 1,5

  function create(t5, out, tw) {
    const S = { brick: t5, cat: out.slice(), water: tw, gas: { 'SM-11202': 0, 'SM-11203': 0 }, hold: 0 };
    return {
      state: S,
      setCold() { S.brick = AMB; S.cat = S.cat.map(() => AMB); S.water = AMB; S.hold = 0; },
      /** Газ или воздух через печь: C — кДж/(ч·К), tad — адиабатическая температура; возвращает выход печи */
      furnace(h, C, tad) {
        const phi = 1 - Math.exp(-UA_BRICK / C), k = phi * C / M.brick;
        const t = tad + phi * (S.brick - tad);
        S.brick += (tad - S.brick) * (1 - Math.exp(-k * h / 3600));
        return t;
      },
      /** Газ через слои: C и адиабатический выход каждого слоя */
      beds(h, C, tad) {
        for (let i = 0; i < 4; i++) S.cat[i] += (tad[i] - S.cat[i]) * (1 - Math.exp(-C[i] * h / 3600 / M.cat[i]));
        return S.cat;
      },
      /**
       * Горелка печи SM-11202: держит скорость нагрева кладки, сколько хватает 5 Гкал/ч. Воздуха берёт до половины PFD, у верхних
       * температур — меньше: иначе всё тепло горелки уносит воздух. Возвращает { q — нм³/ч, t — газ из печи, C }
       */
      heatFurnace(h, rate) {
        if (!rate && S.brick >= RAMP.hold && S.hold < RAMP.holdH) S.hold += h / 3600;
        const holding = !rate && S.brick >= RAMP.hold && S.hold < RAMP.holdH, end = S.brick >= RAMP.brickEnd;
        const need = holding || end ? 0 : (rate || RAMP.brick[S.brick < RAMP.hold ? 0 : 1]) * M.brick;       // кДж/ч в кладку
        const P = BURNER['SM-11202'];
        const give = (q) => { const C = q * CP_AIR, phi = 1 - Math.exp(-UA_BRICK / C); return phi * (P - C * (S.brick - AMB)); };
        let q = AIR.half;
        if (give(q) < need) { let lo = AIR.min, hi = q; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (give(m) < need) hi = m; else lo = m; } q = lo; }
        const C = q * CP_AIR, phi = 1 - Math.exp(-UA_BRICK / C);
        const tad = Math.min(AMB + P / C, S.brick + need / (phi * C));
        S.gas['SM-11202'] = Math.max(0, C * (tad - AMB)) / LHV;
        return { q, C, t: this.furnace(h, C, tad) };
      },
      /** Горячий воздух EX-11208 на верх каждого слоя (PA-11203…06). Возвращает { q, t — воздух на слои } */
      heatBeds(h) {
        const C = AIR.conv / 4 * CP_AIR, lim = BURNER['SM-11203'] * 0.9 / 4;                       // 0,9 — КПД подогревателя, допущение
        let heat = 0, tHot = 0;
        const tad = S.cat.map((t, i) => {
          const need = t < RAMP.catEnd ? Math.min(RAMP.cat, (RAMP.catEnd + 1 - t) * 10) * M.cat[i] : 0;
          const x = Math.min(500, AMB + lim / C, t + need / C);                                    // не выше 500 °C: регламент, стр. 169
          heat += C * (x - AMB); tHot = Math.max(tHot, x);
          return x;
        });
        this.beds(h, [C, C, C, C], tad);
        S.gas['SM-11203'] = heat / 0.9 / LHV;
        return { q: AIR.conv, t: tHot };
      },
      /** Стоит без газа: остывание через изоляцию */
      idle(h, what) {
        const k = (a, m) => 1 - Math.exp(-a * h / 3600 / m);
        if (what.brick) S.brick += (AMB - S.brick) * k(LOSS.brick, M.brick);
        if (what.cat) S.cat = S.cat.map((t, i) => t + (AMB - t) * k(LOSS.cat, M.cat[i]));
      },
      /** Вода котла: q — тепло газа, use — тепло, ушедшее с паром, кДж/ч */
      boiler(h, q, use, tMax) {
        S.water = Math.max(AMB, Math.min(tMax, S.water + (q - use - LOSS.boiler * (S.water - AMB)) * h / 3600 / M.boiler));
      },
    };
  }

  const API = { create, M, RAMP, AIR, BURNER, AMB, LHV, CP_AIR };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinWarm = API;
})();
