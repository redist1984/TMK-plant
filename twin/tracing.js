'use strict';
/*
 * Обогрев трубопроводов серы паром 0,5 МПа.
 *
 * По временному технологическому регламенту (§4.1.2): для обогрева
 * трубопроводов серы применяется пар 0,5 МПа, полученный
 * редуцированием с 0,8 МПа — «чтобы избежать перегрева серы и не допустить
 * увеличения вязкости». Плавление оптимально при 135…145 °C, выше 160 °C
 * вязкость резко растёт.
 *
 * Что считается:
 *   1. Тепловой баланс трубы: сера приходит из бака уже жидкой (135…145 °C),
 *      пар в рубашке греет трубу, часть тепла уходит в среду. Раньше сера входила
 *      в расчёт с 60 °C, и обогрев «плавил» её заново.
 *   2. Вязкость серы как функция температуры: минимум около 150 °C,
 *      рост и при остывании, и при перегреве.
 *   3. Влияние вязкости на расход: густая сера качается хуже.
 *
 *   const tr = TwinTracing.create();
 *   tr.step(1, { steam_t_h: 1.93, tSteam: 158.8, sulfur_t_h: 20.48, tSulfur: 145 });
 *   tr.temp()      // 140 °C
 *   tr.visc()      // относительная вязкость, 1 = норма
 *   tr.flowFactor()// 1 = полный расход
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  const T_STEAM = 158.8;      // °C — насыщение при 0,5 МПа изб. (регламент, табл. 8.1: 158…165)
  const T_SULFUR = 145;       // °C — жидкая сера на входе в трубу (регламент: 135…145)
  const STEAM_NOM = 1.932;    // т/ч — пар на обогрев, паспорт PV-11105 (3147-5N111-03)
  const R_STEAM = 2086;       // кДж/кг — теплота конденсации при 0,5 МПа изб. (IAPWS-IF97)
  const T_AMB = 25;
  const T_BEST = 148;         // °C — минимум вязкости (по регламенту 135…145 рабочая)
  const C_PIPE = 900;         // кДж/К — теплоёмкость участка трубы с серой
  const K_STEAM = 3.4;        // кВт/К — теплоотдача от пара к трубе (оценка, источника нет)
  const K_LOSS = 0.55;        // кВт/К — потери в среду (оценка, источника нет)
  const CP_SULFUR = 1.0;      // кДж/(кг·К)

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /** Относительная вязкость: 1 при T_BEST, растёт при отклонении.
   *  Ниже 135 °C — сера густеет и вот-вот застынет, выше 160 °C — резкий рост.
   *  Держим на уровне модуля: функцию проверяют отдельно от шага. */
  function viscosity(t) {
    const d = (t - T_BEST) / 12;
    let nu = 1 + 0.055 * d * d;
    if (t < 135) nu += (135 - t) * 0.6;
    if (t > 160) nu += (t - 160) * 1.4;
    return Math.max(1, nu);
  }

  function create(opt) {
    const o = opt || {};
    const st = {
      temp: o.temp != null ? o.temp : 140,
      visc: 1,
      flowFactor: 1,
      steam_t_h: 0,
    };

    /** Шаг: dt — секунды, input.steam_t_h — пар на обогрев, sulfur_t_h — расход серы */
    function step(dt, input) {
      const i = input || {};
      const steam = i.steam_t_h != null ? i.steam_t_h : STEAM_NOM;
      const tSteam = i.tSteam != null ? i.tSteam : T_STEAM;
      const tIn = i.tSulfur != null ? i.tSulfur : T_SULFUR;
      const sulfur = i.sulfur_t_h != null ? i.sulfur_t_h : 20.48;
      st.steam_t_h = steam;

      // баланс, кВт. Пар отдаёт не больше, чем пропустит стенка: труба не горячее пара.
      const qSteam = Math.min((steam * 1000 / 3600) * R_STEAM, Math.max(0, K_STEAM * (tSteam - st.temp)));
      const qSulfur = (sulfur * 1000 / 3600) * CP_SULFUR * (st.temp - tIn);
      const qLoss = K_LOSS * (st.temp - T_AMB);
      const dT = (qSteam - qSulfur - qLoss) / C_PIPE;
      st.temp = clamp(st.temp + dT * dt, 20, 220);

      st.visc = viscosity(st.temp);
      // Густая сера качается хуже. В рабочей зоне 135…160 °C (регламент, п. 4.1.2) поправки нет: насосы выбраны на эту
      // вязкость, а сера из баланса исчезать не должна (раньше терялось 0,9 % подачи). Вне зоны — оценка, источника нет
      const over = st.visc - viscosity(st.temp < T_BEST ? 135 : 160);
      st.flowFactor = st.temp >= 135 && st.temp <= 160 ? 1 : clamp(1 / (1 + 0.85 * Math.max(0, over)), 0.15, 1);
      return st;
    }

    return {
      step,
      state: st,
      temp() { return st.temp; },
      visc() { return st.visc; },
      flowFactor() { return st.flowFactor; },
      setSteam(v) { st.steam_t_h = v; },
    };
  }

  const API = { create, viscosity, CONST: { T_STEAM, T_SULFUR, STEAM_NOM, R_STEAM, T_BEST, K_STEAM, K_LOSS, C_PIPE } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinTracing = API;
})();
