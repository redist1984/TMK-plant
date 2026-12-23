'use strict';
/*
 * Модель отделения 135 — пусковой котёл FU-13501 (газ, 10 т/ч): пар для первого пуска завода —
 * плавление серы, поддержание температуры, деаэратор (регламент, п. 4.2.9.3). В обычной работе стоит.
 *
 * Источники (папка поставщика «Пусковой котёл», 22.12.2026, и регламент, стр. 226–227):
 *   - шильдик WNS10-1.25-Q: 10 т/ч, 1,25 МПа изб., 194 °C, питательная вода 20 °C;
 *   - таблица уставок на чертеже U10-32-2-0: сигнал давления 1,27 МПа, блокировка 1,28; уровень: +50 — сигнал,
 *     −50 — останов горелки и сигнал, +40 — стоп насоса, −40 — пуск насоса;
 *   - протоколы проверки предохранительных клапанов котла: 1,25 и 1,32 МПа;
 *   - горелка: 850 м³/ч газа (регламент, стр. 227); минимум 78,6 м³/ч, продувка 105 с, теплота газа 35,81 МДж/м³ —
 *     отчёт об испытаниях TBG 800 ME, № 23X0525-XR18;
 *   - насос KQDQ50-12-168: 12 м³/ч, 168 м (шильдик; в регламенте — 196 м и 15 кВт, на шильдике двигателя 11 кВт);
 *   - нормальный уровень на 875 мм выше оси, корпус Ø2640 с изоляцией — U10-32-2-0, U10-1-4-0.
 * Тепло: свойства воды и пара — IAPWS-IF97.
 *
 * Решения (docs/resheniya-dvoinik.md):
 *   — рабочее давление 0,8 МПа: пар идёт прямо в сеть 0,8 МПа, редукционного клапана на P&ID нет;
 *   — нижний предохранительный клапан открывается при 1,25 МПа (протокол), а не при 1,30 (чертёж).
 * Допущения:
 *   K1 — зеркало воды 10,7 м²: ширина на уровне 875 мм при внутреннем радиусе 1,25 м (Ø2640 минус изоляция) и длина
 *        около 6 м — по масштабу чертежа, цифры на скане не читаются;
 *   K2 — воды в котле 15 т: объём ниже уровня около 26 м³, часть его занимают топка и трубы. От этого зависит
 *        только скорость растопки и падения давления;
 *   K3 — КПД постоянный, из номинала: тепло пара 10 т/ч к теплу 850 м³/ч газа, 88–89 %;
 *   K4 — остывание остановленного котла и набухание уровня не считаются; продувки нет (расхода в документах нет);
 *   K5 — при малом расходе пара горелка гаснет при +0,05 МПа к заданию и зажигается при −0,05: дифференциала
 *        в документах нет.
 *
 * Модуль работает и в Node, и в браузере (self.TwinStartBoiler).
 */
(function () {
  const P_ATM = 0.101325;
  const DESIGN = {
    steam_t_h: 10, p: 1.25, tFeed: 20, pSet: 0.8,
    pAlarm: 1.27, pTrip: 1.28, pValve: 1.25,
    lAlarmHi: 50, lStop: 40, lStart: -40, lTrip: -50,
    gas_m3h: 850, gasMin_m3h: 78.6, purge_s: 105, lhv: 35.81,
    pump_m3h: 12, area: 10.7, water_t: 15, band: 0.05,
  };
  // IAPWS-IF97, линия насыщения: [МПа абс., °C, h″ кДж/кг]
  const SAT = [[0.101325, 100, 2675.5], [0.2, 120.2, 2706.2], [0.3, 133.5, 2724.9], [0.5, 151.8, 2748.1], [0.7, 164.9, 2762.8],
    [0.9, 175.4, 2773.0], [1.0, 179.9, 2777.1], [1.2, 188.0, 2783.8], [1.4, 195.0, 2789.0], [1.6, 201.4, 2792.9]];
  function interp(x, from, to) {
    let i = 1;
    while (i < SAT.length - 1 && SAT[i][from] < x) i++;
    const a = SAT[i - 1], b = SAT[i];
    return a[to] + (b[to] - a[to]) * (x - a[from]) / (b[from] - a[from]);
  }
  const tSat = (pg) => interp(pg + P_ATM, 0, 1);
  const pSat = (t) => (t <= 100 ? 0 : interp(t, 1, 0) - P_ATM);
  const CP = 4.35;                           // кДж/(кг·K), вода 100…190 °C, среднее
  const H_FEED = 83.9;                       // кДж/кг, вода 20 °C
  const heatOf = (pg) => interp(pg + P_ATM, 0, 2) - H_FEED;      // кДж на кг пара
  const gasKW = (m3h) => m3h * DESIGN.lhv / 3.6;
  const ETA = DESIGN.steam_t_h / 3.6 * heatOf(DESIGN.p) / gasKW(DESIGN.gas_m3h);
  const RHO = 892;                           // кг/м³, вода при 175 °C

  const PUMPS = ['PP-13501A', 'PP-13501B'], BURNER = 'XX-13501';

  function create(opt) {
    const o = opt || {};
    const st = {
      t: o.hot ? tSat(DESIGN.pSet) : DESIGN.tFeed, level: 0, demand: 1,
      burner: false, lit: false, purge: 0, gas: 0, steam: 0, trip: null, valve: false,
      auto: { 'PP-13501A': false, 'PP-13501B': false }, run: { 'PP-13501A': false, 'PP-13501B': false },
    };

    function start() { st.burner = true; st.lit = false; st.purge = 0; }
    function step1(dt) {
      const d = DESIGN, p = pSat(st.t);
      // защита: останов горелки до нового пуска оператором
      const why = st.level <= d.lTrip ? 'уровень' : p >= d.pTrip ? 'давление' : null;
      if (why && st.burner) { st.burner = false; st.lit = false; st.trip = why; }
      // насос, поставленный в работу, держит уровень между −40 и +40 мм
      for (const n of PUMPS) {
        if (!st.auto[n] || st.level >= d.lStop) st.run[n] = false;
        else if (st.level <= d.lStart) st.run[n] = true;
      }
      const feed = PUMPS.filter((n) => st.run[n]).length * d.pump_m3h * 0.998;                    // т/ч
      // пар уходит в сеть, когда котёл её держит: ниже 0,7 МПа отдача падает, ниже 0,6 задвижка закрыта
      st.steam = st.demand * d.steam_t_h * Math.max(0, Math.min(1, (p - 0.6) / 0.1));
      const hSteam = interp(p + P_ATM, 0, 2);
      // тепло, которое уносит пар и забирает холодная питательная вода, кВт
      const out = st.steam / 3.6 * (hSteam - CP * st.t) + feed / 3.6 * (CP * st.t - H_FEED);
      // горелка: продувка, затем плавное регулирование по давлению
      let q = 0;
      if (st.burner) {
        if (!st.lit) {
          if (p <= d.pSet - d.band || st.purge > 0 || st.t < 100) {
            st.purge += dt;
            if (st.purge >= d.purge_s) { st.lit = true; st.purge = 0; }
          }
        } else {
          const min = gasKW(d.gasMin_m3h) * ETA, max = gasKW(d.gas_m3h) * ETA;
          q = Math.max(min, Math.min(max, out + (d.pSet - p) * 60000));
          if (p >= d.pSet + d.band) { st.lit = false; q = 0; }
        }
      }
      st.gas = q / ETA * 3.6 / d.lhv;
      st.t += (q - out) * dt / (d.water_t * 1000 * CP);
      st.t = Math.max(d.tFeed, st.t);
      // предохранительный клапан сбрасывает избыток
      st.valve = pSat(st.t) >= d.pValve;
      if (st.valve) st.t = tSat(d.pValve);
      const next = st.level + (feed - st.steam) * dt / 3600 * 1e6 / (RHO * d.area);
      st.level = Math.max(-220, Math.min(220, next));      // стекло X49H-16, L = 440 мм
    }

    const byTag = {
      'FIT-13501': () => st.gas,
      'FIT-13502': () => PUMPS.filter((n) => st.run[n]).length * DESIGN.pump_m3h,
      'FIT-13503': () => st.steam,
      'PI-13502': () => pSat(st.t),
      'LIT-13501A': () => Math.round(st.level), 'LIT-13501B': () => Math.round(st.level),
    };
    return {
      get(key) {
        const m = /^tag:(.+)$/.exec(key || '');
        if (m) return byTag[m[1]] ? byTag[m[1]]() : null;
        return key === 'boiler:t' ? st.t : null;
      },
      /** Горелка и насосы: true/false; чужой тег — null. Насос в автомате между пусками стоит */
      isRunning: (t) => (t === BURNER ? st.burner : t in st.run ? st.run[t] : null),
      setRunning(t, v) {
        if (t === BURNER) { if (v) { st.trip = null; start(); } else { st.burner = false; st.lit = false; st.gas = 0; } }
        else if (t in st.run) { st.auto[t] = !!v; st.run[t] = !!v && st.level < DESIGN.lStop; }
      },
      /** Сколько пара берёт сеть, доля от 10 т/ч */
      setLoad(v) { st.demand = Math.max(0, Math.min(1, v || 0)); },
      alarms() {
        const p = pSat(st.t), a = [];
        if (st.level <= DESIGN.lTrip) a.push('уровень ниже −50 мм: горелка остановлена');
        if (st.level >= DESIGN.lAlarmHi) a.push('уровень выше +50 мм');
        if (p >= DESIGN.pAlarm) a.push('давление выше 1,27 МПа');
        if (st.valve) a.push('открыт предохранительный клапан, 1,25 МПа');
        return a;
      },
      tripped: () => st.trip,
      valveOpen: () => st.valve,
      step(dt_s) { let left = Math.max(0, dt_s == null ? 1 : dt_s); while (left > 0) { const dt = Math.min(left, 5); step1(dt); left -= dt; } },
    };
  }

  const API = { create, DESIGN, ETA, tSat, pSat, heatOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinStartBoiler = API;
})();
