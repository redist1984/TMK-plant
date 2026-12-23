'use strict';
/*
 * Гидравлика: расход через клапан, напор насоса, потери в линии.
 *
 * Расход больше не «равен заданию». Он получается из перепада давления:
 *
 *   клапан:  Q = Kv · (ход/100) · √(Δp / ρ_отн)      м³/ч
 *   линия:   Δp = k · Q²                             бар
 *   насос:   Q = Q_ном · √(1 − Δp/Δp_закр)           (падающая характеристика)
 *
 * Константы — паспорта приборов и клапанов 3147-5N111-03 и перечень оборудования
 * регламента (раньше Kv были подобраны под нужный расход).
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  const RHO_WATER = 1.0;

  /** Расход через клапан, м³/ч.
   *  kv   — условная пропускная способность при полном открытии, м³/ч при Δp=1 бар
   *  pos  — ход, %
   *  dp   — перепад на клапане, бар
   *  rho  — относительная плотность
   */
  function valveFlow(kv, pos, dp, rho) {
    const k = Math.max(0, Math.min(100, pos)) / 100;
    const d = Math.max(0, dp);
    return kv * k * Math.sqrt(d / (rho || 1));
  }

  /** Перепад в линии при расходе Q, бар */
  function lineDrop(k, q) {
    return k * q * q;
  }

  /** Расход насоса по падающей характеристике: при закрытой задвижке Q=0 */
  function pumpFlow(qRated, dpRated, dpActual) {
    const r = Math.max(0, Math.min(1, 1 - (dpActual || 0) / (dpRated || 1)));
    return qRated * Math.sqrt(r);
  }

  /** Давление после насоса: напор минус потери в линии, бар */
  function pumpDischarge(pSuction, dpRated, q, qRated) {
    const head = dpRated * (1 - (q / qRated) * (q / qRated));
    return Math.max(0, pSuction + head);
  }

  /* ------------------------------------------------------------------
   * Отделение 111. Источник чисел — паспорта приборов и клапанов 3147-5N111-03.
   * ------------------------------------------------------------------ */
  const KV = (cv) => cv / 1.156;          // Cv (паспорт) → Kv, м³/ч при 1 бар
  /* Клапаны равнопроцентные. Диапазон R = 30 в паспортах не назван, но именно он даёт
     их открытия при расчётном Cv: PV-11105 61 %, LV-11106 64 %, HV-11101 72 %. */
  const RANGE = 30;
  /** Доля Kv при ходе pos, %: равнопроцентная характеристика, закрытый клапан — ноль */
  function eqPercent(pos) {
    const x = Math.max(0, Math.min(100, pos)) / 100;
    return x <= 0 ? 0 : Math.min(1, Math.pow(RANGE, x - 1) * Math.min(1, x / 0.02));
  }

  /** Пар 0,8 МПа на входе отделения (FT-11101: норма 2300, 600…3000 м³/ч, 4,6 кг/м³) */
  const INLET = { p: 0.8, m3: 2300, rho: 4.6, nom: 2300 * 4.6 / 1000 };   // nom = 10,58 т/ч

  /** PV-11105 — пар на обогрев трубопроводов (линия LS-111141-100), 1932 кг/ч, Cv 175 */
  const TRACE = { kv: KV(175), rho: 0.0046, nom: 1.932, p: 0.5, tAmb: 25 };

  /** LV-11106 — технологическая вода в башню (8 м³/ч, Cv 45, 0,3 → 0,25 МПа) */
  const MAKEUP = { kv: KV(45), dp: 0.5, nom: 8 };
  /** HV-11101 — промывная вода на штуцер N7 башни (10 м³/ч, Cv 45, расчётный 17);
   *  перепад — из расчётного Cv: (10 / Kv(17))² = 0,46 бар */
  const WASH = { kv: KV(45), dp: Math.pow(10 / KV(17), 2), nom: 10 };
  /** PP-11106 — циркуляция башни (FT-11103: норма 120, 100…140 м³/ч) */
  const CIRC = { nom: 120 };

  /** Нормальное давление серы у приборов, МПа (3147-5N111-03) и насос, который его держит.
   *  Напоры PP-11101 (40 м — 0,70 МПа) и PP-11102 (35 м — 0,62) это подтверждают; у PP-11104
   *  напор 25 м даёт только 0,44 МПа против 0,61 в паспорте PT-11101 — расхождение
   *  документов, взят паспорт прибора. Кривых насосов нет, поэтому от расхода не зависит. */
  const SULFUR = {
    'PT-11101': { p: 0.61, pump: 'PP-11104' },
    'PT-11102': { p: 0.70, pump: 'PP-11101' },
    'PT-11103': { p: 0.61, pump: 'PP-11102' },
  };

  /** Температура насыщения, °C (twin/melt.js, IAPWS-IF97) */
  function tsat(pGauge) {
    const M = typeof module !== 'undefined' && module.exports ? require('./melt.js') : self.TwinMelt;
    return M.tsat(pGauge + M.P_ATM);
  }

  /** Пар через PV-11105, т/ч: G = Kv·√(1000·Δp·ρ), перепад — не больше критического */
  function traceFlow(pos, pDown, pUp) {
    const p1 = pUp == null ? INLET.p : pUp, crit = (p1 + 0.1013) * 0.5;
    const dp = Math.max(0, Math.min(crit, p1 - pDown)) * 10;                  // бар
    return TRACE.kv * eqPercent(pos) * Math.sqrt(1000 * dp * 1000 * TRACE.rho) / 1000;
  }
  /** Сколько пара конденсирует обогрев при давлении p: доля от нормы по напору температур */
  function traceDemand(p) {
    return TRACE.nom * (tsat(p) - TRACE.tAmb) / (tsat(TRACE.p) - TRACE.tAmb);
  }

  /**
   * Гидравлический шаг: ходы клапанов и работающие насосы → давления и расходы.
   * input: { pvPos, lvPos, hvPos, steamIn_t_h, pumpOn: {'PP-11101': bool, …},
   *   pNet — давление в сети 0,8 МПа: падает, когда пара некому дать (twin/chain.js) }
   */
  function step(input) {
    const i = input || {};
    const on = (base) => !i.pumpOn || i.pumpOn[base] !== false;
    const pos = (v, d) => (v != null ? v : d);

    // пар на обогрев: давление после клапана — где приток равен конденсации
    const pvPos = pos(i.pvPos, 34.7);
    const pNet = Math.min(INLET.p, pos(i.pNet, INLET.p));
    let lo = 0, hi = pNet;
    for (let n = 0; n < 30; n++) {
      const p = (lo + hi) / 2;
      if (traceFlow(pvPos, p, pNet) > traceDemand(p)) lo = p; else hi = p;
    }
    const p05 = (lo + hi) / 2;

    /* Давление на входе: регламент — 0,75…0,8 МПа. При отборе выше нормы сеть
       проседает (допущение: на 0,15 МПа при 1,41 нормы), выше 0,8 не поднимается. */
    const q = pos(i.steamIn_t_h, INLET.nom) / INLET.nom;
    const pIn = Math.min(pNet, Math.max(0.45, INLET.p - 0.15 * (q * q - 1)));

    const sulfurP = {};
    for (const t in SULFUR) sulfurP[t] = on(SULFUR[t].pump) ? SULFUR[t].p : 0;

    const circ = on('PP-11106') ? CIRC.nom : 0;
    return {
      pIn, p05,
      trace_t_h: traceFlow(pvPos, p05, pNet),
      sulfurP,
      makeup_m3_h: valveFlow(MAKEUP.kv * eqPercent(pos(i.lvPos, 63.7)), 100, MAKEUP.dp, RHO_WATER),
      // промывная вода отходит от нагнетания PP-11106: насос стоит — воды нет
      wash_m3_h: circ ? valveFlow(WASH.kv * eqPercent(pos(i.hvPos, 71.4)), 100, WASH.dp, RHO_WATER) : 0,
      circ_m3_h: circ,
    };
  }

  const API = { valveFlow, lineDrop, pumpFlow, pumpDischarge, eqPercent, step, CONST: { INLET, TRACE, MAKEUP, WASH, CIRC, SULFUR, RANGE } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinPhysics = API;
})();
