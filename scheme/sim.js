'use strict';
/*
 * Модель реального времени для схемы.
 *
 * Каждая единица оборудования имеет СВОЁ состояние: спаренные насосы
 * PP-11101A и PP-11101B включаются и выключаются независимо, мешалки тоже.
 * Всё состояние адресуется тегом, как на щите.
 *
 *   const sim = TwinSim.create();
 *   sim.toggle('PP-11101A');        // пуск/останов одной единицы
 *   sim.setSp('CV-12101A', 12);     // задание конвейеру, т/ч
 *   sim.step(1);                    // шаг 1 с
 *   sim.get('melt.sulfur');
 *
 * Логика повторяет щит: у механизма есть HS (пуск/стоп), II (работает),
 * XLA (авария), у клапана — задание и положение.
 */
(function () {
  const NOM = 20.48;           // номинал подачи серы, т/ч
  const SHIFT_H = 8;   // ч, смена: режим работы непрерывный трёхсменный (регламент, разд. 1, стр. 3)
  const AREA = 5;              // площадь зеркала бака, м²
  const TAU_T = 240;           // инерция температуры, с
  const Phys = self.TwinPhysics || null;
  const RHO_COND = 0.962, RHO_WATER = 1.0;          // т/м³: конденсат 95 °C, вода
  /* Пар 0,8 МПа отделения, т/ч (FT-11101). Норма по паспорту прибора 2300 м³/ч = 10,58 т/ч
     (3147-5N111-03), то же даёт практический расход регламента 0,4…0,5 кг/кг серы (п. 4.1.2).
     Плавление и обогрев труб модель считает; остаток (рубашки баков, потери) — разность с
     нормой. Его раскладки в документах нет, поэтому он принят постоянным. */
  const STEAM_IN_NOM = Phys ? Phys.CONST.INLET.nom : 10.58;
  const TRACE_NOM = Phys ? Phys.CONST.TRACE.nom : 1.932;
  const MELT_NOM = self.TwinProcess ? self.TwinProcess.steamForMelt(NOM) : 1.39;
  const STEAM_REST = STEAM_IN_NOM - TRACE_NOM - MELT_NOM;
  // бак конденсата TK-11106: конденсат приходит не горячее 100 °C (бак под атмосферой) и остывает по пути. 90 °C — паспорт
  // TE-11108 при полном расходе пара; меньше конденсата — сильнее остывает, до 36 °C воздуха (PFD, поток 1)
  const T_AMB = 36.2, COND_LOSS = Math.log((100 - T_AMB) / (90 - T_AMB));
  const condTemp = (q) => (q > 0.01 ? T_AMB + (100 - T_AMB) * Math.exp(-COND_LOSS * STEAM_IN_NOM / q) : T_AMB);
  const A_TOWER = Math.PI * 1.2 * 1.2;              // м², TW-11101 Ø2400
  const VALVE_RATE = 20;       // скорость хода клапана, %/с

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* Единицы оборудования: тег → как ведёт себя при пуске/останове */
  const UNITS = {
    'CV-12101A': { kind: 'conveyor', sp: NOM / 2, running: true },
    'CV-12101B': { kind: 'conveyor', sp: NOM / 2, running: true },
    // Пары насосов A/B — 1 рабочий + 1 резервный, а не параллельно. Регламент, перечень
    // оборудования: PP-11102A/B, PP-11105A/B, PP-11106A/B, PP-11109 — «2 шт. (1 рабочий +
    // 1 резервный)»; PP-12201A/B — «один из насосов является резервным» (п. 4.2.2).
    // У PP-11101/11103/11104/11108 в перечне только «2 шт.»: производительность каждого
    // (20…80 м³/ч) больше потока серы (≈11,4 м³/ч), поэтому так же 1 + 1. Резерв B стоит,
    // перевод на него — кнопкой пуска (АВР в документах нет).
    'PP-11101A': { kind: 'pump', running: true },
    'PP-11101B': { kind: 'pump', running: false, standby: true },
    'PP-11102A': { kind: 'pump', running: true },
    'PP-11102B': { kind: 'pump', running: false, standby: true },
    'PP-11103A': { kind: 'pump', running: true },
    'PP-11103B': { kind: 'pump', running: false, standby: true },
    'PP-11104A': { kind: 'pump', running: true },
    'PP-11104B': { kind: 'pump', running: false, standby: true },
    'PP-11105A': { kind: 'pump', running: true },
    'PP-11105B': { kind: 'pump', running: false, standby: true },
    'PP-11107': { kind: 'pump', running: true },
    'PP-11106A': { kind: 'pump', running: true },
    'PP-11106B': { kind: 'pump', running: false, standby: true },
    'PP-11108A': { kind: 'pump', running: true },
    'PP-11108B': { kind: 'pump', running: false, standby: true },
    'PP-11109A': { kind: 'pump', running: true },
    'PP-11109B': { kind: 'pump', running: false, standby: true },
    'AG-11101A': { kind: 'agitator', running: true },
    'AG-11101B': { kind: 'agitator', running: true },
    'AG-11102': { kind: 'agitator', running: true },
    'AG-11103': { kind: 'agitator', running: true },
    'BO-11101': { kind: 'fan', running: true },
    'MR-12101A': { kind: 'vibrator', running: true },
    'MR-12101B': { kind: 'vibrator', running: true },
    'MR-12101C': { kind: 'vibrator', running: true },
    'MR-12101D': { kind: 'vibrator', running: true },
  };

  /* Контуры регулирования: как на лицевой панели тренажёра —
     PV (положение), SP (задание), OP (выход), режим АВТО/РУЧН. */
  /* Уставка хранится в единицах измерения (мм, МПа, м³/ч), выход — в %.
     Так же на щите: SP в технических единицах, OP в процентах хода. */
  const LOOPS = {
    // роли клапанов — паспорта 3147-5N111-03 и таблица DCS:
    // PV-11105 — пар на обогрев трубопроводов, держит PT-11105 (раньше — «пар на плавление»)
    'PV-11105': { sp: 0.5, pos: 34.7, op: 34.7, mode: 'A', unit: 'МПа', min: 0.2, max: 0.75 },
    // LV-11106 — технологическая вода в башню TW-11101, держит LT-11106 (раньше — отбор из TK-11102)
    'LV-11106': { sp: 1600, pos: 63.7, op: 63.7, mode: 'A', unit: 'мм', min: 0, max: 3200 },
    // HV-11101 — промывная вода на штуцер N7 башни от нагнетания PP-11106
    'HV-11101': { sp: 10, pos: 71.4, op: 71.4, mode: 'A', unit: 'м³/ч', min: 0, max: 25 },
    // уровень TK-11102 (LT-11101) держит частота насоса PP-11101A/B; насос даёт 20 м³/ч на 100 %
    'SC-PP-11101': { sp: 1500, pos: 57.1, op: 57.1, mode: 'A', unit: 'мм', min: 0, max: 2500 },
    'CSV-11101A': { sp: 100, pos: 100, op: 100, mode: 'A', unit: '%', min: 0, max: 100 },
  };

  function create(opt) {
    const o = opt || {};
    const units = JSON.parse(JSON.stringify(UNITS));
    const loops = JSON.parse(JSON.stringify(LOOPS));

    // тепловой баланс аппаратов: температуры и уровни считаются физикой
    const thermal = self.TwinThermal ? self.TwinThermal.create() : null;
    const physics = self.TwinPhysics || null;
    const Pid = self.TwinPid || null;
    const Lim = self.TwinLimits || null;
    const Tracing = self.TwinTracing || null;
    const JournalMod = self.TwinJournal || null;
    const Motors = self.TwinMotors || null;
    const Proc = self.TwinProcess || null;
    const Melt = self.TwinMelt || null;
    const TIME_SCALE = self.TwinThermal ? self.TwinThermal.TIME_SCALE : 1;

    /* ПИД-контуры: PV берётся из аппаратов и гидравлики, OP идёт на клапан */
    const ctrls = Pid ? {
      'SC-PP-11101': Pid.create({ kp: 0.5, ki: 0.02, dir: -1, sp: loops['SC-PP-11101'].sp, op: loops['SC-PP-11101'].op }),
      'LV-11106': Pid.create({ kp: 0.05, ki: 0.00001, dir: 1, sp: loops['LV-11106'].sp, op: loops['LV-11106'].op }),
      'PV-11105': Pid.create({ kp: 20, ki: 5, dir: 1, sp: loops['PV-11105'].sp, op: loops['PV-11105'].op, band: 0.002 }),
      'HV-11101': Pid.create({ kp: 4, ki: 0.6, dir: 1, sp: loops['HV-11101'].sp, op: loops['HV-11101'].op, band: 0.05 }),
    } : null;

    // обогрев трубопроводов серы паром 0,5 МПа
    const trace = Tracing ? Tracing.create() : null;

    const journal = JournalMod ? JournalMod.create({ size: 300 }) : null;

    /* Ручной ввод: оператор может зафиксировать показание прибора.
       Пока навязка стоит, значение не пересчитывается; сняли — снова живёт. */
    const forced = Object.create(null);

    const state = {
      t: 0,
      speed: 60,          // ускорение времени: 60 → 1 минута за секунду
      sulfur: NOM,
      steam: MELT_NOM,          // на плавление, т/ч
      steamIn: STEAM_IN_NOM,    // весь пар 0,8 МПа (FT-11101), т/ч
      alarms: [],
      interlocks: [],
      // диапазон шкалы уровня: до какой отметки заполнен аппарат (мм)
      levelHi: {
        'LT-11101': 2500, 'LT-11102': 2500, 'LT-11103': 2500, 'LT-11104': 2500,
        'LT-11105': 1500, 'LT-11106': 3200, 'LT-11107': 2000,
      },
      levels: {
        'LT-11101': 1500, 'LT-11102': 1500, 'LT-11103': 1500,
        'LT-11104': 1500, 'LT-11105': 1200, 'LT-11106': 1600, 'LT-11107': 900,
      },
      temps: { melt: 145, t1: 145, t2: 145, t3: 145, t4: 145, cond: 90, gas: 70 },
      // лента: частота, скорость и расход считаются от задания весов.
      // Паспорт CV-12101A/B: 650 мм, 0…0,8 м/с, 70 т/ч (twin/process.js); до первого шага — стоят
      belts: {
        'CV-12101A': { freq: 0, v: 0, load: 0, Q: NOM / 2 },
        'CV-12101B': { freq: 0, v: 0, load: 0, Q: NOM / 2 },
      },
      // засорение фильтров: растёт с пропущенной серой
      clog: { 'FR-11101A': 0, 'FR-11101B': 0, 'FR-11102': 0 },
      tModel: 0,
      filterDuty: 'FR-11101A',
      steamNeed: MELT_NOM,
    };

    /* Лента: частота преобразователя → скорость ленты → загрузка → расход.
       Это физика привода, а не «задание равно расходу»:
       Q = 3,6 · q · v,  v = v_ном · f / f_ном. */
    function beltStep() {
      for (const [tag, u] of Object.entries(units)) {
        if (u.kind !== 'conveyor') continue;
        const b = state.belts[tag] || (state.belts[tag] = { freq: 0, v: 0, load: 0, Q: 0 });
        if (!u.running) { b.freq = 0; b.v = 0; b.load = 0; b.Q = 0; continue; }
        if (Proc) {
          b.freq = Proc.beltFreq(Proc.BELT, u.sp);
          b.v = Proc.beltSpeed(Proc.BELT, b.freq);
          b.Q = Proc.beltFlow(Proc.BELT, b.freq);
          b.load = Proc.beltLoad(Proc.BELT, b.Q, b.freq);
        } else {
          b.freq = 25 * (u.sp / (NOM / 2));
          b.v = 0.5 * (u.sp / (NOM / 2));
          b.load = u.sp / (3.6 * Math.max(1e-6, b.v));
          b.Q = u.sp;
        }
      }
    }

    /** Суммарная подача: сумма фактических расходов лент */
    function feed() {
      let q = 0;
      for (const [tag, u] of Object.entries(units)) {
        if (u.kind !== 'conveyor') continue;
        q += state.belts[tag] ? state.belts[tag].Q : 0;
      }
      return q;
    }

    /** Приток по ваннам: нитка A идёт в TK-11101B, нитка B — в TK-11101A (план 3147-5Hg121-04 и 3147-5G111-08) */
    function feedByBath() {
      return {
        'TK-11101A': state.belts['CV-12101B'] ? state.belts['CV-12101B'].Q : 0,
        'TK-11101B': state.belts['CV-12101A'] ? state.belts['CV-12101A'].Q : 0,
      };
    }

    /* Шаг модели. Явная схема (Эйлер) устойчива, пока шаг модельного времени много меньше
       постоянных времени аппаратов: у обогреваемой трубы серы τ = C/(G·cp + k) ≈ 900/6,2 ≈ 145 с
       (twin/tracing.js). На ×600 один тик 0,25 с — это 150 с модели: температура трубы и
       вязкость раскачивались, подача серы падала до 3 т/ч, плавитель остывал до 55 °C
       (замечание владельца 11.11.2026: тревоги в установившемся режиме). Поэтому длинный
       шаг делится на части не длиннее STEP_MAX секунд модели. */
    const STEP_MAX = 10;
    function step(dt) {
      const n = Math.max(1, Math.ceil(dt * state.speed / STEP_MAX));
      for (let i = 0; i < n; i++) stepOnce(dt / n);
    }

    function stepOnce(dt) {
      state.t += dt;
      state.tModel += dt * state.speed;      // модельное время, с — для смен фильтров
      beltStep();

      // 1. контуры: ПИД считает выход по заданию и измерению
      if (ctrls) {
        if (!H) H = hydro();
        const pvPres = H ? H.p05 : 0.5;
        const pvWater = H ? H.wash_m3_h : 10;

        // уровни идут в модельном времени — их регуляторы тоже
        const opPump = ctrls['SC-PP-11101'].update(loops['SC-PP-11101'].sp, state.levels['LT-11101'], dt * state.speed);
        const opLevel = ctrls['LV-11106'].update(loops['LV-11106'].sp, state.levels['LT-11106'], dt * state.speed);
        const opPres = ctrls['PV-11105'].update(loops['PV-11105'].sp, pvPres, dt);
        const opWater = ctrls['HV-11101'].update(loops['HV-11101'].sp, pvWater, dt);

        if (loops['SC-PP-11101'].mode === 'A') loops['SC-PP-11101'].op = opPump;
        if (loops['LV-11106'].mode === 'A') loops['LV-11106'].op = opLevel;
        if (loops['PV-11105'].mode === 'A') loops['PV-11105'].op = opPres;
        if (loops['HV-11101'].mode === 'A') loops['HV-11101'].op = opWater;
      }

      // 2. клапаны отрабатывают выход: в АВТО — OP регулятора, в РУЧН — OP оператора
      for (const [tag, l] of Object.entries(loops)) {
        const target = l.op;
        const d = target - l.pos;
        const h = l.unit === 'мм' ? dt * state.speed : dt;   // контуры уровня — в модельном времени
        l.pos += clamp(d, -VALVE_RATE * h, VALVE_RATE * h);
      }

      H = hydro();

      // 2. обогрев трубы: пар через PV-11105 при давлении PT-11105. Сера входит уже жидкой,
      //    из бака TK-11105; труба не может стать горячее пара.
      if (trace) {
        const trSteam = H ? H.trace_t_h : TRACE_NOM;
        trace.step(dt * state.speed, {
          steam_t_h: trSteam,
          tSteam: Melt && H ? Melt.tsat(H.p05 + Melt.P_ATM) : undefined,
          sulfur_t_h: feed(),
          tSulfur: state.temps.t4,
        });
        state.traceSteam = trSteam;
        state.traceTemp = trace.temp();
        state.traceVisc = trace.visc();
        state.traceFactor = trace.flowFactor();
      }

      // 3. подача серы — сумма заданий конвейеров с поправкой на вязкость
      state.sulfur = feed() * (state.traceFactor != null ? state.traceFactor : 1);

      // 3. пар на плавление — из теплового баланса. Своего регулирующего клапана у него нет
      //    (PV-11105 стоит на обогреве труб): ванна берёт столько, сколько конденсирует.
      state.steamNeed = Proc ? Proc.steamForMelt(state.sulfur) : (state.sulfur / NOM) * MELT_NOM;
      const steamTarget = state.steamNeed;
      state.steam += clamp(steamTarget - state.steam, -0.5 * dt, 0.5 * dt);
      state.steamIn = state.steam + (state.traceSteam || 0) + STEAM_REST;

      // 4. аппараты: тепловой и материальный баланс (twin/thermal.js)
      const dtm = dt * state.speed;      // модельное время
      const anyPump = Object.values(units).some((u) => u.kind === 'pump' && u.running);
      // работает ли хоть один насос пары A/B
      const pairOn = (base) => !!((units[base + 'A'] && units[base + 'A'].running) || (units[base + 'B'] && units[base + 'B'].running));
      if (thermal) {
        const v = thermal.step(dtm, {
          feed: feedByBath(),
          steam_t_h: state.steam,
          pumpOn: anyPump,
          outFraction: loops['SC-PP-11101'].pos / 100,
        });
        state.vessels = v;
        state.levels['LT-11101'] = v['TK-11102'].level;
        state.levels['LT-11102'] = v['TK-11104'].level;
        state.levels['LT-11103'] = v['TK-11103'].level;
        state.levels['LT-11104'] = v['TK-11105'].level;
        // бак конденсата: приходит конденсат пара, откачивают насосы PP-11105
        const condIn = state.steamIn / RHO_COND;           // м³/ч: сколько пара сконденсировалось
        const condOut = pairOn('PP-11105') ? condIn : 0;
        state.levels['LT-11105'] = clamp(
          state.levels['LT-11105'] + (condIn - condOut) / 20.25 * 1000 * dtm / 3600, 0, 1500);

        // башня: PP-11106 качает воду по кругу (промывка HV-11101 — оттуда же) и уровень не
        // меняет. Подпитка — LV-11106; убыль (унос, испарение, отбор на фильтр-пресс) отдельно в
        // документах не дана и принята равной норме подпитки 8 м³/ч, пока башня орошается.
        const twrIn = H ? H.makeup_m3_h : 8;
        const twrOut = pairOn('PP-11106') ? 8 : 0;
        state.levels['LT-11106'] = clamp(
          state.levels['LT-11106'] + (twrIn - twrOut) / A_TOWER * 1000 * dtm / 3600, 0, 3200);

        // подземная ёмкость VE-11102 (2×2×2 м): медленный приток дренажа с фильтр-пресса
        const ugIn = 0.4;
        const ugOut = pairOn('PP-11109') ? ugIn : 0;
        state.levels['LT-11107'] = clamp(
          state.levels['LT-11107'] + (ugIn - ugOut) / 4 * 1000 * dtm / 3600, 0, 2000);
        state.temps.melt = v['TK-11101A'].temp;
        state.temps.meltB = v['TK-11101B'].temp;
        state.temps.t1 = v['TK-11102'].temp;
        state.temps.t2 = v['TK-11104'].temp;
        state.temps.t3 = v['TK-11103'].temp;
        state.temps.t4 = v['TK-11105'].temp;
      }
      state.temps.cond += clamp((condTemp(state.steamIn) - state.temps.cond) * dt / TAU_T, -0.2 * dt, 0.2 * dt);
      state.temps.gas += clamp(((state.sulfur > 1 ? 70 : 25) - state.temps.gas) * dt / TAU_T, -0.3 * dt, 0.3 * dt);

      /* 5. расход по агрегатам и засорение фильтров.
         Расход серы делят пары насосов, конденсат и воду качают свои линии.
         Отсюда мощность на валу P = ρgQH/η и ток моторов. */
      const rhoSulfur = 1.792;                                // т/м³ жидкой серы
      const m3 = (t_h) => (t_h || 0) / rhoSulfur;
      // пара 1 + 1: весь поток идёт через работающий насос; если работают оба — пополам
      const pair = (base, q) => {
        const a = !!(units[base + 'A'] && units[base + 'A'].running);
        const b = !!(units[base + 'B'] && units[base + 'B'].running);
        const n = (a ? 1 : 0) + (b ? 1 : 0);
        return { [base + 'A']: a ? q / n : 0, [base + 'B']: b ? q / n : 0 };
      };
      state.pumpQ = Object.assign({},
        pair('PP-11101', m3(state.sulfur)), pair('PP-11102', m3(state.sulfur)),
        pair('PP-11103', m3(state.sulfur)), pair('PP-11104', m3(state.sulfur)),
        pair('PP-11105', state.steamIn / RHO_COND), pair('PP-11106', H ? H.circ_m3_h : 120),
        // рабочего расхода PP-11107 в документах нет — паспортная подача
        { 'PP-11107': units['PP-11107'].running ? 40 : 0 },
        pair('PP-11108', 5), pair('PP-11109', 4));
      if (Proc) {
        const dh = (dt * state.speed) / 3600;                 // часы модельного времени
        // FR-11101A/B по очереди: смена — 8 ч (режим трёхсменный, регламент, разд. 1);
        // в каждой смене один фильтрует весь поток, второй на очистке от шлака
        const shift = Math.floor(state.tModel / 3600 / SHIFT_H);
        const duty = shift % 2 === 0 ? 'FR-11101A' : 'FR-11101B';
        const spare = duty === 'FR-11101A' ? 'FR-11101B' : 'FR-11101A';
        if (state.filterDuty !== duty) state.clog[duty] = 0;      // вышел из очистки чистым
        state.filterDuty = duty;
        state.clog[duty] = Proc.filterClog(state.clog[duty], dh, state.sulfur);
        state.clog[spare] = 0;
        state.clog['FR-11102'] = Proc.filterClog(state.clog['FR-11102'], dh, state.sulfur);
      }

      // 6. аварийные уставки и блокировки
      if (Lim) {
        const vals = {
          'TE-11101A': state.temps.melt,
          'TE-11101B': state.vessels ? state.vessels['TK-11101B'].temp : state.temps.melt,
          'TE-11102B': state.temps.t1, 'TE-11103B': state.temps.t2, 'TE-11104B': state.temps.t3, 'TE-11105B': state.temps.t4,
          'TE-11102A': state.temps.t1, 'TE-11103A': state.temps.t2,
          'TE-11104A': state.temps.t3, 'TE-11105A': state.temps.t4,
          'LT-11101': state.levels['LT-11101'], 'LT-11102': state.levels['LT-11102'],
          'LT-11103': state.levels['LT-11103'], 'LT-11104': state.levels['LT-11104'],
          'LT-11105': state.levels['LT-11105'], 'LT-11106': state.levels['LT-11106'],
          'LT-11107': state.levels['LT-11107'],
        };
        const prev = (state.alarms || []).map((a) => a.tag + a.kind).join(',');
        const next = Lim.check(vals);
        const nextKey = next.map((a) => a.tag + a.kind).join(',');
        if (journal && prev !== nextKey) {
          for (const a of next) {
            if (!(state.alarms || []).some((x) => x.tag === a.tag && x.kind === a.kind)) {
              journal.addOnce('alarm', a.tag, a.text, state.t, 30);
            }
          }
        }
        state.alarms = next;
        const acts = Lim.interlock(state.alarms);
        state.interlocks = acts;
        if (journal) for (const a of acts) journal.addOnce('interlock', a.id, a.reason, state.t, 60);
        for (const a of acts) for (const t of a.pumps) if (units[t]) units[t].running = false;
      }
    }

    /** Гидравлический срез: давления и расходы по ходам клапанов */
    function hydro() {
      if (!physics) return null;
      const on = (base) => !!((units[base + 'A'] && units[base + 'A'].running) || (units[base + 'B'] && units[base + 'B'].running));
      return physics.step({
        pvPos: loops['PV-11105'].pos,
        lvPos: loops['LV-11106'].pos,
        hvPos: loops['HV-11101'].pos,
        steamIn_t_h: state.steamIn, pNet: state.pNet,
        pumpOn: { 'PP-11101': on('PP-11101'), 'PP-11102': on('PP-11102'), 'PP-11104': on('PP-11104'), 'PP-11106': on('PP-11106') },
      });
    }
    let H = null;
    const p1 = () => (H ? H.pIn : 0.8);
    const p05 = () => (H ? H.p05 : 0.5);
    /** Расход пара на входе, м³/ч — в единицах FT-11101 (плотность 4,6 кг/м³, паспорт) */
    const steamInM3 = () => state.steamIn * 1000 / (Phys ? Phys.CONST.INLET.rho : 4.6);

    function get(key) {
      if (!key) return null;
      // навязка по тегу прибора имеет приоритет над расчётом
      if (forced[key] != null) return forced[key];
      if (key.indexOf('level:') === 0) return state.levels[key.slice(6)];
      if (key.indexOf('pos:') === 0) return loops[key.slice(4)] ? loops[key.slice(4)].pos : null;
      if (key === 'tank:melt') return state.temps.melt;
      if (key === 'tank:meltB') return state.temps.meltB != null ? state.temps.meltB : state.temps.melt;
      if (key === 'tank:1') return state.temps.t1;
      if (key === 'tank:2') return state.temps.t2;
      if (key === 'tank:3') return state.temps.t3;
      if (key === 'tank:4') return state.temps.t4;
      if (key === 'tank:cond') return state.temps.cond;
      // TE-11109 — газ после скруббера TW-11101: модели скруббера нет, «нет данных» (регламент,
      // КИП 111: 50/35 °C). Раньше — постоянные 70 °C без источника, тревога H (50 °C) при пуске
      if (key === 'tank:gas') return null;
      if (key === 'trace:temp') return state.traceTemp != null ? state.traceTemp : null;
      if (key === 'trace:visc') return state.traceVisc != null ? state.traceVisc : null;
      if (key.indexOf('sw:') === 0) {           // концевой выключатель клапана
        const l = loops[key.slice(3)];
        if (!l) return null;
        return l.pos >= 99 ? 1 : (l.pos <= 1 ? 0 : 0.5);   // 1 откр, 0 закр, 0.5 промеж.
      }
      // CT-11101 (электропроводность конденсата), PT-11107 (промывная вода на всасе PP-11106) и PHT-11101 (pH этой
      // воды) модель не считает — «нет данных». Раньше их «оживляли» формулами от расхода пара без источника
      if (key === 'flow:tower') return H ? H.wash_m3_h : null;      // промывная вода через HV-11101, м³/ч
      if (key === 'flow:makeup') return H ? H.makeup_m3_h : null;   // вода через LV-11106, м³/ч
      if (key === 'flow:circ') return H ? H.circ_m3_h : null;       // FT-11103, м³/ч
      if (key === 'steam:in') return state.steamIn;                 // весь пар 0,8 МПа, т/ч
      if (key === 'steam:inM3') return steamInM3();                 // то же по FT-11101, м³/ч
      if (key === 'steam:trace') return state.traceSteam != null ? state.traceSteam : null;
      if (key === 'cond:flow') return state.pumpQ ? state.pumpQ['PP-11105A'] + state.pumpQ['PP-11105B'] : null;   // FT-11102, м³/ч
      if (key === 'p1:') return p1();
      // давление серы у прибора, МПа: pSulfur:PT-11101, pSulfur:PT-11102, pSulfur:PT-11103
      if (key.indexOf('pSulfur:') === 0) return H && H.sulfurP[key.slice(8)] != null ? H.sulfurP[key.slice(8)] : null;
      if (key === 'p05:') return p05();
      // температура пара на входе (TE-11106 — 0,8 МПа изб., TE-11107 — 0,5 МПа изб.):
      // насыщение при давлении линии, IAPWS-IF97 (twin/melt.js). Регламент, табл. 8.1:
      // 175÷180 °C и 158÷165 °C.
      if (key === 'filter:duty') return state.filterDuty;   // какой из FR-11101A/B фильтрует
      if (key === 'tsteam:08') return Melt ? Melt.tsat(p1() + Melt.P_ATM) : null;
      if (key === 'tsteam:05') return Melt ? Melt.tsat(p05() + Melt.P_ATM) : null;
      if (key === 'dP:') {
        // перепад на фильтре первой ступени, МПа
        if (Proc) return 1000 * Proc.filterDp(state.filterDuty, state.sulfur, state.clog[state.filterDuty]);
        return 1.2 + 0.35 * state.steam / MELT_NOM;
      }
      if (key.indexOf('freq:') === 0) {           // частота преобразователя, Гц
        const b = state.belts[key.slice(5)];
        return b ? b.freq : null;
      }
      if (key.indexOf('speed:') === 0) {          // скорость ленты, м/с
        const b = state.belts[key.slice(6)];
        return b ? b.v : null;
      }
      if (key.indexOf('load:') === 0) {           // загрузка ленты, кг/м
        const b = state.belts[key.slice(5)];
        return b ? b.load : null;
      }
      if (key.indexOf('filterdp:') === 0) {
        const tag = key.slice(9);
        if (Proc) return 1000 * Proc.filterDp(tag, state.sulfur / 2, state.clog[tag] || 0);
        return null;
      }
      if (key === 'steam:need') return state.steamNeed;
      if (key.indexOf('conv:') === 0) {
        // весы показывают фактический расход по ленте, а не задание
        const tag = key.slice(5);
        const b = state.belts[tag];
        if (b) return b.Q;
        const u = units[tag];
        return u && u.running ? u.sp : 0;      // стоит — сразу ноль
      }
      if (key === 'melt.sulfur') return feed() * (state.traceFactor != null ? state.traceFactor : 1);
      if (key === 'melt.steam08') return state.steam;
      if (key === 'melt.tMelt') return state.temps.melt;
      if (key.indexOf('motor:') === 0) {
        const t = key.slice(6);
        if (!Motors) return units[t] && units[t].running ? 100 : 0;
        const m = Motors.state(t, {
          running: !!(units[t] && units[t].running),
          visc: state.traceVisc != null ? state.traceVisc : 1,
        });
        return m ? Math.round(m.feedback * 100) : null;
      }
      return null;
    }

    return {
      state,
      units,
      loops,
      step,
      get,
      /** Состояние единицы по тегу */
      isRunning(tag) { return !!(units[tag] && units[tag].running); },
      toggle(tag) {
        if (!units[tag]) return false;
        units[tag].running = !units[tag].running;
        if (journal) {
          journal.addOnce('unit', tag, units[tag].running ? 'пуск' : 'останов',
            state.t, 5);
        }
        return units[tag].running;
      },
      setRunning(tag, on) {
        if (!units[tag]) return;
        const was = units[tag].running;
        units[tag].running = !!on;
        if (journal && was !== units[tag].running) {
          journal.addOnce('unit', tag, units[tag].running ? 'пуск' : 'останов', state.t, 5);
        }
      },
      /** Задание: расход для конвейера, положение для клапана */
      sp(tag) {
        if (units[tag] && units[tag].kind === 'conveyor') return units[tag].sp;
        if (loops[tag]) return loops[tag].sp;
        return null;
      },
      setSp(tag, v) {
        if (units[tag] && units[tag].kind === 'conveyor') { units[tag].sp = clamp(v, 0, 70); return; }
        if (loops[tag]) {
          const l = loops[tag];
          // уставка в единицах измерения контура: мм, МПа, м³/ч
          const before = l.sp;
          l.sp = clamp(v, l.min != null ? l.min : 0, l.max != null ? l.max : 100);
          if (ctrls && ctrls[tag]) ctrls[tag].setSp(l.sp);
          if (journal && before !== l.sp) {
            journal.add('sp', tag, 'SP ' + before + ' → ' + l.sp + ' ' + (l.unit || ''), state.t);
          }
        }
      },
      position(tag) { return loops[tag] ? loops[tag].pos : null; },
      /** Режим контура и выход, как на лицевой панели */
      loop(tag) { return loops[tag] || null; },
      setMode(tag, m) {
        if (!loops[tag]) return;
        loops[tag].mode = m === 'M' ? 'M' : 'A';
        if (ctrls && ctrls[tag]) ctrls[tag].setMode(loops[tag].mode);
        if (journal) journal.add('mode', tag, loops[tag].mode === 'A' ? 'АВТО' : 'РУЧН.', state.t);
      },
      /** Давление сети пара 0,8 МПа: кто её держит, решает twin/chain.js */
      setSteamNet(p) { state.pNet = p; },
      steamNet: () => (state.pNet == null ? 0.8 : state.pNet),
      setSpeed(v) { state.speed = Math.max(1, Math.min(3600, +v || 1)); },
      speed() { return state.speed; },
      setOp(tag, v) {
        if (!loops[tag]) return;
        loops[tag].op = clamp(v, 0, 100);
        if (ctrls && ctrls[tag]) ctrls[tag].setOp(loops[tag].op);
      },
      alarms() { return state.alarms || []; },
      /** Электрика механизма: мощность, ток, обратный сигнал */
      motor(tag) {
        if (!Motors) return null;
        let shaftKw = null;
        if (Proc && state.pumpQ && state.pumpQ[tag] != null) {
          const rated = Motors.RATED[tag];
          // перепад — из паспортного напора: Δp = ρ·g·H
          const dp = rated && rated.h ? Proc.pumpDpFromHead(rated.h, rated.rho) : 0.7;
          shaftKw = Proc.pumpPower({}, state.pumpQ[tag], dp);
        }
        return Motors.state(tag, {
          running: this.isRunning(tag),
          visc: state.traceVisc != null ? state.traceVisc : 1,
          shaftKw: shaftKw,
        });
      },
      /** Расход через агрегат, м³/ч — для панели и проверок */
      flow(tag) {
        return state.pumpQ ? state.pumpQ[tag] : null;
      },
      /** Навязать показание прибора вручную */
      force(tag, value) {
        forced[tag] = value;
        if (journal) journal.add('process', tag, 'ручной ввод ' + value, state.t);
      },
      /** Снять навязку — значение снова считается моделью */
      unforce(tag) {
        const had = forced[tag] != null;
        delete forced[tag];
        if (journal && had) journal.add('process', tag, 'ввод снят', state.t);
        return had;
      },
      /** Запас в аппарате: уровень становится таким, дальше его ведёт баланс (twin/manual.js) */
      setLevel(tag, mm) {
        const v = clamp(+mm || 0, 0, state.levelHi[tag] || 2500);
        const tank = { 'LT-11101': 'TK-11102', 'LT-11102': 'TK-11104', 'LT-11103': 'TK-11103', 'LT-11104': 'TK-11105' }[tag];
        if (tank && thermal) thermal.vessels[tank].level = v;
        state.levels[tag] = v;
        if (journal) journal.add('process', tag, 'уровень задан вручную: ' + v + ' мм', state.t);
      },
      levelHi(tag) { return state.levelHi[tag] || 2500; },
    isForced(tag) { return forced[tag] != null; },
      forcedKeys: () => Object.keys(forced),
      forcedValue(tag) { return forced[tag]; },
      journal() { return journal ? journal.list() : []; },
      pending() { return journal ? journal.pending() : []; },
      ackAll() { return journal ? journal.ackAll() : 0; },
      ack(id) { return journal ? journal.ack(id) : false; },
      interlocks() { return state.interlocks || []; },
      /** Все единицы: для отрисовки состояний */
      snapshot() {
        const out = {};
        for (const [tag, u] of Object.entries(units)) out[tag] = u.running;
        for (const [tag, l] of Object.entries(loops)) out[tag] = l.pos;
        return out;
      },
    };
  }

  const API = { create, UNITS, LOOPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinSim = API;
})();
