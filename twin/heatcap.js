'use strict';
// IIFE: файл подключается и как модуль Node, и как обычный <script>.
(function () {
/*
 * Температуры газа из теплового расчёта, а не из проекта.
 *
 * Основа — энтальпия компонентов газа: h(T) = ∫cp dT по табличным значениям
 * теплоёмкости (J/моль·K). Таблицы взяты для N2, O2, SO2, SO3, H2O(г) в
 * диапазоне 300…1500 K с шагом 100–200 K и интегрируются трапециями. Это грубее
 * полиномов NASA, но прозрачно: любую точку можно проверить руками.
 *
 * Теплосъём аппаратов (котёл-утилизатор, перегреватели, экономайзеры) задан
 * по проекту и масштабируется расходом газа — то есть «сколько тепла снимает
 * аппарат» берётся из баланса, а «какая получится температура» считается.
 */

const R = 8.314;

// cp, J/(моль·K) — NIST Chemistry WebBook, уравнения Шомейта. Раньше у SO2 и SO3
// стояли числа на 5–9 и 10–14 % ниже справочных, и нагрев слоёв выходил завышенным
// (1-й слой 615 °C против 608 по PFD). Со справочными cp выходы слоёв совпадают с PFD.
const CP = {
  N2:   [29.1, 29.2, 29.6, 30.1, 30.8, 31.4, 32.1, 32.7, 33.2, 34.1, 34.8],
  O2:   [29.4, 30.1, 31.1, 32.1, 33.0, 33.7, 34.4, 34.9, 35.3, 36.0, 36.5],
  SO2:  [39.9, 43.5, 46.6, 49.0, 51.0, 52.5, 53.6, 54.5, 55.2, 56.3, 57.0],
  SO3:  [50.8, 57.7, 63.1, 67.2, 70.4, 72.8, 74.6, 75.9, 77.0, 78.6, 79.7],
  H2O:  [33.6, 34.3, 35.2, 36.3, 37.5, 38.7, 40.0, 41.3, 42.5, 45.0, 47.1],
};
const T_GRID = [300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1300, 1500];

const clampT = (T) => Math.min(T_GRID[T_GRID.length - 1], Math.max(T_GRID[0], T));

/** cp компонента при температуре T (K), линейная интерполяция по таблице. */
function cp(comp, T) {
  const tab = CP[comp];
  if (!tab) return 0;
  const t = clampT(T);
  for (let i = 1; i < T_GRID.length; i++) {
    if (t <= T_GRID[i]) {
      const f = (t - T_GRID[i - 1]) / (T_GRID[i] - T_GRID[i - 1]);
      return tab[i - 1] + f * (tab[i] - tab[i - 1]);
    }
  }
  return tab[tab.length - 1];
}

// h в узлах сетки, накопленная трапециями: h() вызывается тысячи раз за шаг, считать сумму каждый раз дорого
const H_GRID = {};
for (const k in CP) {
  H_GRID[k] = [0];
  for (let i = 1; i < T_GRID.length; i++) H_GRID[k][i] = H_GRID[k][i - 1] + ((CP[k][i - 1] + CP[k][i]) / 2) * (T_GRID[i] - T_GRID[i - 1]) * 1e-3;
}

/** h(T) = ∫cp dT от 300 K до T, кДж/моль. */
function h(comp, T) {
  const tab = CP[comp];
  if (!tab) return 0;
  const t = clampT(T);
  let i = 1;
  while (t > T_GRID[i]) i++;
  const t0 = T_GRID[i - 1], c0 = tab[i - 1];
  const c = c0 + (t - t0) / (T_GRID[i] - t0) * (tab[i] - c0);
  return H_GRID[comp][i - 1] + ((c0 + c) / 2) * (t - t0) * 1e-3;   // J/моль → кДж/моль
}

/** Энтальпия смеси: состав {N2, O2, SO2, SO3, H2O} в кмоль, T в K → кДж. */
function mixH(comp, T) {
  let s = 0;
  for (const k in comp) {
    if (!CP[k]) continue;
    // h — кДж/моль, состав — кмоль: 1 кмоль = 1000 моль
    s += (comp[k] || 0) * h(k, T) * 1000;
  }
  return s;
}

/** Температура смеси с энтальпией H (кДж), методом деления пополам. */
function TfromH(comp, H) {
  let lo = 300;
  let hi = 1600;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) break;      // точнее double не бывает
    if (mixH(comp, mid) < H) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Состав газа в КМОЛЬ по результатам модели (Nm3/h → кмоль/ч). */
function composition(nm3) {
  return {
    N2: (nm3.N2 || 0) / 22.414,
    O2: (nm3.O2 || 0) / 22.414,
    SO2: (nm3.SO2 || 0) / 22.414,
    SO3: (nm3.SO3 || 0) / 22.414,
    H2O: (nm3.H2O || 0) / 22.414,
  };
}

const API = { cp, h, mixH, TfromH, composition, CP, T_GRID, R };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TwinTemps = API;
})();
