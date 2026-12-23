'use strict';
// IIFE: файл подключается и как модуль Node, и как обычный <script>.
(function () {
/*
 * Плавление серы и её фильтрация.
 *
 * Считается из теплоты процесса, а не «по нормативу»:
 *
 *   нагрев твёрдой серы   36 → 115 °C   cp ≈ 0,705 кДж/(кг·K)
 *   плавление             115 °C         ΔH ≈ 53,7 кДж/кг (1,72 кДж/моль)
 *   перегрев расплава     115 → 145 °C   cp ≈ 1,0 кДж/(кг·K)
 *
 * Пар: 0,8 МПа изб. (насыщенный, 175 °C) — плавление; 0,5 МПа изб. (159 °C) —
 * обогрев чанов и трасс. Давления избыточные: в таблице DCS «0,8 МПа (G)»
 * (TE-11106, FT-11101), регламент, табл. 8.1, стр. 35: пар 0,75÷0,8 МПа и
 * 175÷180 °C, пар 0,5 МПа и 158÷165 °C. Раньше здесь стояли свойства пара при
 * 0,8 и 0,5 МПа абс. (170 и 152 °C) — это расходилось с регламентом.
 * Конденсат возвращается, его тепло не учитываем (возврат в цикл).
 *
 * Данные — из проектного обоснования: производительность плавления ≥45 т/ч,
 * пар 0,8 МПа, расплав ~145 °C, двухступенчатая фильтрация с зольностью
 * ≤30 ppm после первой ступени и ≤15 ppm после второй.
 */

const MB = {
  cpSolid: 0.705,      // кДж/(кг·K)
  cpLiquid: 1.0,       // кДж/(кг·K)
  dhFusion: 53.7,      // кДж/кг
  tMelt: 115,          // °C, температура плавления
  // свойства насыщения — таблицы водяного пара (IAPWS-IF97) при 0,9 и 0,6 МПа абс.
  tSteam08: 175.4,     // °C, насыщенный пар 0,8 МПа изб.
  hSteam08: 2773.0,    // кДж/кг
  hCond08: 742.6,      // кДж/кг (конденсат при 0,8 МПа изб.)
  tSteam05: 158.8,     // °C, насыщенный пар 0,5 МПа изб.
  hSteam05: 2756.1,
  hCond05: 670.4,
  designCapacity: 45,  // т/ч, проектная производительность плавления
  ashAfter1: 30,       // ppm, после первой ступени
  ashAfter2: 15,       // ppm, после второй ступени
};

/** Тепло на плавление, кВт. */
function heatNeed(sulfur_t_h, tFeed, tMeltTarget) {
  const m = sulfur_t_h * 1000;              // кг/ч
  const t1 = Math.min(tFeed, MB.tMelt);
  const qSolid = m * MB.cpSolid * Math.max(0, MB.tMelt - t1);
  const qFusion = m * MB.dhFusion;
  const qLiquid = m * MB.cpLiquid * Math.max(0, tMeltTarget - MB.tMelt);
  const totalKjH = qSolid + qFusion + qLiquid;
  return {
    solidKw: round(qSolid / 3600, 1),
    fusionKw: round(qFusion / 3600, 1),
    liquidKw: round(qLiquid / 3600, 1),
    totalKw: round(totalKjH / 3600, 1),
    totalKjH: totalKjH,
  };
}

/**
 * @param {object} c управления: sulfur_t_h, tFeed, tMelt, ashFeed, tracing
 * @returns {object} тепло, пар, зольность, кек
 */
function solve(c) {
  const sulfur = Math.max(0, c.sulfur_t_h != null ? c.sulfur_t_h : 20.48);
  const tFeed = c.tFeed != null ? c.tFeed : 36;          // сера со склада
  const tMelt = c.tMelt != null ? c.tMelt : 145;         // расплав на выходе
  const ashFeed = c.ashFeed != null ? c.ashFeed : 120;   // ppm в исходной сере

  const heat = heatNeed(sulfur, tFeed, tMelt);
  const steam08_kg_h = heat.totalKjH / (MB.hSteam08 - MB.hCond08);
  const steam08 = steam08_kg_h / 1000;

  // обогрев чанов и трасс: оценка по доле от плавления (проект: 16 т/ч на
  // плавление + обогрев + деаэратор, из них плавление ≈1,4 т/ч)
  const tracing = c.tracing != null ? c.tracing : 0.6;   // т/ч, обогрев
  const steam05 = tracing;

  // зола: вход → кек + фильтрат. Считаем, что ступени снимают до проектных
  // значений, если вход не слишком грязный.
  const ashAfter1 = Math.min(MB.ashAfter1, ashFeed);
  const ashAfter2 = Math.min(MB.ashAfter2, ashAfter1);
  // масса золы: ppm × т/ч → кг/ч
  const ashIn = (ashFeed * sulfur) / 1000;
  const ashOut = (ashAfter2 * sulfur) / 1000;
  const ashRemoved = Math.max(0, ashIn - ashOut);

  // диатомит: расход по проекту не задан, оцениваем как 1,5 массы снятой золы
  const diatomite = ashRemoved * 1.5;
  const cake = ashRemoved + diatomite;

  const loadPct = (sulfur / MB.designCapacity) * 100;

  return {
    sulfur_t_h: round(sulfur, 2),
    tFeed: round(tFeed, 1),
    tMelt: round(tMelt, 1),
    heat: heat,
    steam08_t_h: round(steam08, 2),
    steam05_t_h: round(steam05, 2),
    steamTotal_t_h: round(steam08 + steam05, 2),
    ash: {
      feedPpm: round(ashFeed, 0),
      after1Ppm: round(ashAfter1, 1),
      after2Ppm: round(ashAfter2, 1),
      removed_kg_h: round(ashRemoved, 2),
      cake_t_h: round(cake / 1000, 3),
      diatomite_kg_h: round(diatomite, 2),
      ok: ashAfter2 <= MB.ashAfter2,
    },
    loadPct: round(loadPct, 1),
    limits: {
      capacityOk: sulfur <= MB.designCapacity,
      ashOk: ashAfter2 <= MB.ashAfter2,
      tempOk: tMelt >= 135 && tMelt <= 145,
    },
  };
}

function round(v, d) {
  const k = 10 ** d;
  return Math.round(v * k) / k;
}

/**
 * Температура насыщения воды, °C, по давлению, МПа абс. —
 * IAPWS-IF97, область 4, обратное уравнение T_s(p) (611 Па … 22,064 МПа).
 */
function tsat(pAbsMPa) {
  if (!(pAbsMPa > 0)) return null;
  const n = [0.11670521452767e4, -0.72421316703206e6, -0.17073846940092e2, 0.12020824702470e5,
    -0.32325550322333e7, 0.14915108613530e2, -0.48232657361591e4, 0.40511340542057e6,
    -0.23855557567849, 0.65017534844798e3];
  const b = Math.pow(Math.min(pAbsMPa, 22.064), 0.25);
  const E = b * b + n[2] * b + n[5];
  const F = n[0] * b * b + n[3] * b + n[6];
  const G = n[1] * b * b + n[4] * b + n[7];
  const D = (2 * G) / (-F - Math.sqrt(F * F - 4 * E * G));
  return (n[9] + D - Math.sqrt((n[9] + D) * (n[9] + D) - 4 * (n[8] + n[9] * D))) / 2 - 273.15;
}
/** Атмосферное давление для перевода изб. → абс., МПа */
const P_ATM = 0.101325;

const API = { solve, heatNeed, MB, tsat, P_ATM };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TwinMelt = API;
})();
