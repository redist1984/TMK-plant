'use strict';
/*
 * Аварийные уставки и блокировки отделения 111.
 *
 * Уставки — таблица DCS 3147-5N100-03 (сверка selftest-ом с twin/dcs-signals.data.js), блокировки — логические схемы
 * проекта, лист 111 (twin/interlocks.data.js: I-101, I-111, I-103, I-104, I-105). До 23.12.2026 здесь стояли уставки и
 * блокировки без источника (низкая температура 120/135 °C, уровни 300/700/2000/2300 мм, давление пара, останов
 * конвейеров по переливу, закрытие пара по перегреву): в проекте их нет, поэтому убраны.
 * Давления, расходы и кислотность без строки уставки в таблице DCS тревог не дают.
 *
 * Четыре уровня, как на щите: LL (аварийно низкий), L (низкий),
 * H (высокий), HH (аварийно высокий).
 *
 *   const lim = TwinLimits.create();
 *   lim.check({ 'TE-11101A': 165, 'LT-11101': 2400 })  → список нарушений
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  /* [LL, L, H, HH] — null означает «граница не задана» */
  const LIMITS = {
    'TE-11101A': [null, null, 150, null],
    'TE-11101B': [null, null, 150, null],
    'TE-11102A': [null, null, 150, null], 'TE-11102B': [null, null, 165, null],
    'TE-11103A': [null, null, 150, null], 'TE-11103B': [null, null, 165, null],
    'TE-11104A': [null, null, 150, null], 'TE-11104B': [null, null, 165, null],
    'TE-11105A': [null, null, 150, null], 'TE-11105B': [null, null, 165, null],
    'LT-11101': [500, null, 2200, null],
    'LT-11102': [500, null, 2200, null],
    'LT-11103': [500, null, 2200, null],
    'LT-11104': [500, null, 2200, null],
    'LT-11105': [400, null, 1900, null],
    'LT-11106': [900, null, 2800, null],
    'LT-11107': [null, 200, 1700, null],
  };

  // очень низкий уровень → насосы, которые из этой ёмкости качают: [блокировка проекта, насосы]
  const STOPS = {
    'LT-11101': ['I-101', ['PP-11101A', 'PP-11101B']],
    'LT-11102': ['I-111', ['PP-11103A', 'PP-11103B']],
    'LT-11103': ['I-103', ['PP-11102A', 'PP-11102B']],
    'LT-11104': ['I-104', ['PP-11104A', 'PP-11104B']],
    'LT-11105': ['I-105', ['PP-11105A', 'PP-11105B']],
  };

  /* Простое описание: что делать при нарушении */
  const TEXT = {
    LL: 'аварийно низкий',
    L: 'низкий',
    H: 'высокий',
    HH: 'аварийно высокий',
  };

  /** Проверка одного значения: возвращает 'LL' | 'L' | 'H' | 'HH' | null */
  function level(tag, value) {
    const L = LIMITS[tag];
    if (!L || value == null || !isFinite(value)) return null;
    const [ll, l, h, hh] = L;
    if (hh != null && value >= hh) return 'HH';
    if (h != null && value >= h) return 'H';
    if (ll != null && value <= ll) return 'LL';
    if (l != null && value <= l) return 'L';
    return null;
  }

  /** Все нарушения по набору значений */
  function check(values) {
    const out = [];
    for (const [tag, v] of Object.entries(values || {})) {
      const k = level(tag, v);
      if (k) out.push({ tag, kind: k, value: v, text: TEXT[k] });
    }
    return out;
  }

  /* ------------------------------------------------------------------
   * Блокировки: что делать при аварии. Возвращает список действий.
   * ------------------------------------------------------------------ */
  function interlock(alarms) {
    return alarms.filter((a) => a.kind === 'LL' && STOPS[a.tag]).map((a) => ({
      action: 'stopPumps', id: STOPS[a.tag][0], pumps: STOPS[a.tag][1],
      reason: STOPS[a.tag][0] + ': ' + a.tag + ' очень низкий — насосы ' + STOPS[a.tag][1][0] + '/B остановлены',
    }));
  }

  const API = { LIMITS, STOPS, level, check, interlock, TEXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinLimits = API;
})();
