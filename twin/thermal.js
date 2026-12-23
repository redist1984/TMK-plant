'use strict';
/*
 * Тепловой и материальный баланс аппаратов отделения 111.
 *
 * Физика, а не «подтягивание к уставке»:
 *
 *   материальный баланс:  dM/dt = q_приход − q_расход   →  уровень
 *   тепловой баланс:      C·dT/dt = Q_пар − Q_нагрев − Q_потери
 *
 * Приход серы в ванну — от своего конвейера: A кормит TK-11101B, B — TK-11101A (план 3147-5Hg121-04).
 * Остановили конвейер: приток в ванну стал нулём, а пар продолжает греть.
 *
 * Константы из перечня оборудования 3147-5G111-06 и проектного режима:
 *   ванна Ø6000×4614, V = 110 м³, зеркало 28,3 м²
 *   бак 4500×4500×2500, V = 50,6 м³, зеркало 20,25 м²
 *   пар 0,8 МПа на само плавление: 1,39 т/ч на 20,48 т/ч серы, 2100 кДж/кг
 *   (весь пар отделения по FT-11101 — 10,6 т/ч, см. scheme/sim.js)
 *   сера: ρ = 1800 кг/м³, cp = 1,0 кДж/(кг·К), плавление 54 кДж/кг
 *
 * ВНИМАНИЕ: при реальной теплоёмкости ванна 110 м³ имеет постоянную времени
 * около 19 часов. В двойнике время ускоряется (см. TIME_SCALE), иначе
 * изменения не увидеть.
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  /* ПАСПОРТ (перечень 3147-5G111-06):
       TK-11101A/B — Ø6000×4614, V = 110 м³;
       TK-11102…11105 — 4500×4500×2500, V = 50,6 м³,
                        площадь поверхности нагрева F = 62,8 м²;
       среда — жидкая сера, плотность 1792 кг/м³. */
  const RHO = 1792;          // кг/м³ — по перечню оборудования
  const CP = 1.0;            // кДж/(кг·К)
  const LATENT = 54;         // кДж/кг — плавление
  const H_STEAM = 2100;      // кДж/кг — конденсация пара 0,8 МПа
  const T_IN = 60;           // °C — твёрдая сера на входе
  const T_AMB = 25;          // °C
  const T_WORK = 145;        // °C — рабочая температура ванны, регламент 135…145
  const K_LOSS = 0.09;       // кВт/К — потери в среду (подобрано по проектному режиму)
  const TIME_SCALE = 60;     // ускорение времени в двойнике
  const F_BATH = 28.3;       // м² — зеркало ванны Ø6000 (ванны в перечне без F)
  const F_TANK = 62.8;       // м² — поверхность нагрева баков, из паспорта
  const A_TANK = 4.5 * 4.5;  // м² — зеркало бака 4500×4500 (уровень считается по нему, не по F_TANK)
  const Q_NOM = 20.48;       // т/ч — проектный поток серы
  // обороты PP-11101 (частотный привод SC-PP-11101A/B), при которых бак 1-й ступени отдаёт
  // проектный поток: насос даёт 20 м³/ч (регламент, стр. 180–190), нужно 20,48/1,792 = 11,4
  const POS_NOM = Q_NOM / (20 * RHO / 1000);

  /* Аппарат: объём, зеркало, начальное состояние */
  function vessel(volume, area, level, temp) {
    return { volume, area, level, temp, qIn: 0, qOut: 0 };
  }

  function create(opt) {
    const vessels = {
      'TK-11101A': vessel(110, F_BATH, 4000, 145),
      'TK-11101B': vessel(110, F_BATH, 4000, 145),
      'TK-11102': vessel(50.6, A_TANK, 1500, 145),
      'TK-11103': vessel(50.6, A_TANK, 1500, 145),
      'TK-11104': vessel(50.6, A_TANK, 1500, 145),
      'TK-11105': vessel(50.6, A_TANK, 1200, 145),
    };

    /**
     * Шаг баланса.
     * input.feed — {'TK-11101A': т/ч, 'TK-11101B': т/ч} от конвейеров
     * input.steam_t_h — пар в рубашки
     * input.pumpOn — работает откачка из ванн
     * input.outFraction — обороты насоса PP-11101, доля 0..1
     */
    function step(dt, input) {
      const feed = (input && input.feed) || {};
      const steam = (input && input.steam_t_h) || 0;
      const pumpOn = input ? input.pumpOn !== false : true;
      const outFrac = (input && input.outFraction != null) ? input.outFraction : POS_NOM;

      /* Пар делится поровну между ваннами (два клапана, одинаковый ход).
         Но подвести тепла больше, чем пропустит поверхность нагрева, нельзя:
         Q = k·F·(T_пара − T_серы), T_пара — насыщение при 0,8 МПа = 175 °C.
         kF: змеевик должен пропустить практический расход пара 0,5 кг на кг серы (регламент, п. 4.1.2, стр. 13)
         при половине подачи завода: 10,24 т/ч × 0,5 × 2100 кДж/кг / 30 К = 99,6 кВт/К (F = 330 м², стр. 178 —
         это 300 Вт/(м²·К)). Раньше было 13,6 — ровно на теоретический пар, без запаса: ванна остывала от
         любой прибавки подачи. Паспортной производительности ванны в документах нет. */
      const T_STEAM_SAT = 175;                                  // °C при 0,8 МПа
      const kF_BATH = (Q_NOM / 2) * 0.5 * 1000 / 3600 * H_STEAM / 30;                                     // кВт/К на ванну
      // каждая ванна конденсирует пар по своей подаче; нет подачи — поровну
      const steamAll = (steam * 1000 / 3600) * H_STEAM;          // кВт, что может дать пар
      const qAll = (feed['TK-11101A'] || 0) + (feed['TK-11101B'] || 0);

      for (const tag of ['TK-11101A', 'TK-11101B']) {
        const v = vessels[tag];
        const q = feed[tag] || 0;                 // т/ч
        v.qIn = q;
        v.qOut = pumpOn ? q : 0;

        // уровень, мм
        const dV = ((v.qIn - v.qOut) * 1000 / RHO) / 3600;      // м³/с
        v.level = Math.max(0, v.level + (dV / v.area) * 1000 * dt);

        // температура: C·dT/dt = Q_пар − Q_нагрев − Q_потери
        const mDot = q * 1000 / 3600;                            // кг/с
        const heat = mDot * (CP * (v.temp - T_IN) + LATENT);     // кВт
        const loss = K_LOSS * (v.temp - T_AMB);
        const C = v.volume * RHO * CP;                           // кДж/К
        // сколько тепла реально проходит через поверхность нагрева
        const qTransfer = Math.max(0, kF_BATH * (T_STEAM_SAT - v.temp));
        // пар подают столько, чтобы держать верх рабочей зоны 135…145 °C (регламент, п. 4.1.2); допущение: отклонение
        // выбирают за 2 ч. Не хватает пара или поверхности — ванна остывает
        const keep = Math.max(0, heat + loss + C * (T_WORK - v.temp) / 7200);
        const duty = Math.min(steamAll * (qAll > 0 ? q / qAll : 0.5), qTransfer, keep);
        v.temp += ((duty - heat - loss) / C) * dt;
        v.duty = duty; v.heat = heat; v.loss = loss;
        v.qTransfer = qTransfer;
      }

      // баки: тепло держится рубашкой, ограничение — площадь нагрева F = 62,8 м²
      const K_FILM = 0.15;                                      // кВт/(м²·К)

      // баки: приход от ванн, отбор насосом PP-11101
      const feedSum = (feed['TK-11101A'] || 0) + (feed['TK-11101B'] || 0);
      // Баки стоят последовательно (регламент, п. 4.2.1): TK-11102 → FR-11101 → TK-11104 →
      // TK-11103 → FR-11111 → TK-11105, через каждый идёт весь поток. Отбор из TK-11102 задают
      // обороты PP-11101, дальше серу передают насосы: сколько пришло, столько ушло.
      const chain = ['TK-11102', 'TK-11104', 'TK-11103', 'TK-11105'];
      let flow = feedSum;
      for (const tag of chain) {
        const v = vessels[tag];
        v.qIn = flow;
        // пустой бак не отдаёт больше, чем в него приходит
        const want = tag === 'TK-11102' ? (Q_NOM * outFrac) / POS_NOM : v.qIn;
        v.qOut = !pumpOn ? 0 : (v.level > 0 ? want : Math.min(want, v.qIn));
        flow = v.qOut;
        const dV = ((v.qIn - v.qOut) * 1000 / RHO) / 3600;
        v.level = Math.max(0, v.level + (dV / v.area) * 1000 * dt);

        // температура бака тянется к температуре ванны, с потерями
        const mDot = v.qIn * 1000 / 3600;
        const a = vessels['TK-11101A'], b = vessels['TK-11101B'];
        const target = a.qIn + b.qIn > 0 ? (a.temp * a.qIn + b.temp * b.qIn) / (a.qIn + b.qIn) : a.temp;
        const Q = mDot * CP * (target - v.temp) - K_LOSS * 0.3 * (v.temp - T_AMB);
        const C = v.volume * RHO * CP;
        v.temp += (Q / C) * dt;
      }

      return vessels;
    }

    return { vessels, step, TIME_SCALE, RHO, CP, LATENT, H_STEAM };
  }

  const API = {
    CONST: { RHO, CP, LATENT, H_STEAM, T_IN, T_AMB, K_LOSS, F_BATH, F_TANK, A_TANK, POS_NOM },
    create, TIME_SCALE,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinThermal = API;
})();
