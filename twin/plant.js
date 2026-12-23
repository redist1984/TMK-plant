'use strict';
// IIFE: файл подключается и как обычный <script>, и как модуль Node.
(function () {
/*
 * Динамика линии 112 → 113 на графе процесса.
 *
 * Что считается физикой, а не коэффициентом:
 *   - массы и концентрации кислоты в ёмкостях VE-11301 / VE-11302: вода и
 *     H2SO4 ведутся отдельно, SO3 из газа идёт в раствор и забирает воду
 *     (SO3 + H2O → H2SO4). Концентрации на выходе башен (99,28 % и 98,56 %)
 *     получаются из стехиометрии и совпадают с проектом без подгонки;
 *   - температура в ёмкостях — из энтальпийного баланса;
 *   - охладители кислоты — ε-NTU, UA откалиброван по проектной точке;
 *   - температура на входе 1-й ступени конвертера — смешение горячего обвода
 *     котла с охлаждённым газом (энтальпии из heatcap.js) с инерцией слоя;
 *   - абсорбция SO3 и сушка воздуха зависят от насоса, концентрации и
 *     температуры кислоты, а уловленный SO3 возвращается в кислоту;
 *   - контуры: концентрация → вода на разбавление, уровень → вывод кислоты.
 *
 * Всё, что можно откалибровать по проектной точке (UA охладителей, тепло
 * поглощения, тепло разбавления), вычисляется при create() из графа (PFD), а
 * не набито числами. Поэтому в проектной точке модель воспроизводит PFD, а
 * вне её отвечает по физике. Чего в документах нет — перечислено в ASSUMPTIONS
 * и показывается на схеме.
 *
 * Модуль ничего не знает про DOM.
 */

const isNode = typeof module !== 'undefined' && module.exports;
const Graph = isNode ? require('./graph.js') : self.TwinGraph;
const Model = isNode ? require('./model.js') : self.TwinModel;
const Cap = isNode ? require('./heatcap.js') : self.TwinTemps;       // это heatcap.js
const Pid = isNode ? require('./pid.js') : self.TwinPid;
const Net = isNode ? require('./heatnet.js') : self.TwinHeatNet;
const Path = isNode ? require('./temps.js') : self.TwinGasPath;
const Conv = isNode ? require('./converter.js') : self.TwinConverter;
const Warm = isNode ? require('./warm.js') : self.TwinWarm;

const M_SO3 = 80.056, M_H2O = 18.015;
const W_PER_SO3 = M_H2O / M_SO3;           // вода, расходуемая на 1 кг SO3
const CP_ACID = 1.45;                      // кДж/(кг·К)
const CP_WATER = 4.186;                    // кДж/(кг·К)
const RHO = 1.79;                         // т/м³, концентрированная кислота
const PURE = 0.998;                        // выше этой концентрации башня не поглощает

/* Допущения: чего нет в документах репозитория. Заменяются паспортами. */
const ASSUMPTIONS = [
  { id: 'A1', text: 'Теплоёмкость кислоты 98 % принята 1,45 кДж/(кг·К).' },
  { id: 'A2', text: 'Объёмы VE-11301 (93 м³) и VE-11302 (39,7 м³) — по регламенту, стр. 200–201; начальное заполнение 60 % принято.' },
  { id: 'A3', text: 'Охладители: сопротивления теплоотдачи кислоты и воды равны в проектной точке, показатель расхода 0,8.' },
  { id: 'A4', text: 'Кривых насосов нет: подача насоса равна проектной, пока он работает.' },
  { id: 'A5', text: 'Окна эффективности абсорбции и сушки по концентрации и температуре кислоты типовые, не из паспорта.' },
  { id: 'A6', text: 'Котёл, теплообменники, пароперегреватели и экономайзеры — метод ε-NTU с проектной точкой PFD (twin/heatnet.js, допущения N1–N4). Температура воздуха снаружи — 36,2 °C по PFD.' },
  { id: 'A7', text: 'Инерция слоя катализатора и газоходов на входе 1-й ступени: постоянная времени 120 с.' },
  { id: 'A8', text: 'В PFD вода охладителей имеет запас 13–35 % против тепла со стороны кислоты; в расчёте принято тепло со стороны кислоты.' },
  { id: 'A9', text: 'VE-11301 в PFD отдаёт кислоту разной температуры (92,5 °C на сушку и 1-ю абсорбцию, 88,5 °C на 2-ю): приняты постоянные смещения секций от средней температуры ёмкости.' },
  { id: 'A10', text: 'Тепло смешения и разбавления калибруется по проектной точке: ёмкости в ней стоят на месте, вне её тепловыделение пропорционально добавляемой воде.' },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const tf = (v, flow) => (flow > 1e-6 ? v : null);

/** ε-NTU, противоток; cr = Cmin/Cmax; ε — относительно Cmin. */
function epsilon(ntu, cr) {
  if (Math.abs(1 - cr) < 1e-9) return ntu / (1 + ntu);
  const e = Math.exp(-ntu * (1 - cr));
  return (1 - e) / (1 - cr * e);
}
function ntuFromEps(eps, cr) {
  let lo = 0, hi = 60;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (epsilon(mid, cr) < eps) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Эффективность по окну: 1 внутри [lo, hi], линейный спад за его пределами. */
function windowEff(x, lo, hi, kLow, kHigh) {
  if (x < lo) return clamp(1 - kLow * (lo - x), 0, 1);
  if (x > hi) return clamp(1 - kHigh * (x - hi), 0, 1);
  return 1;
}

function create(graph, opt) {
  const o = opt || {};
  const D = (id) => graph.streams.get(String(id)).design;
  const A = Object.assign({ vol1: 93, vol2: 39.7, fill: 0.6 }, o.params || {});

  /* ------------------------------------------------------------ проектные потоки */
  const Q = {                                  // подачи насосов, т/ч
    p51: D(51).mass_t_h, p54: D(54).mass_t_h, p63: D(63).mass_t_h, p68: D(68).mass_t_h,
  };
  const frac56 = D(56).mass_t_h / D(54).mass_t_h;     // доля 54 на охладитель EX-11302
  const q77d = D(77).mass_t_h;                         // вспомогательная вода, не регулируется

  /* ------------------------------------------------------------ охладители */
  const coolerDefs = {
    'EX-11301': { acid: [51, 52], water: [81, 82] },
    'EX-11302': { acid: [56, 57], water: [83, 84] },
    'EX-11303': { acid: [58, 59], water: [101, 102] },
    'EX-11304': { acid: [65, 66], water: [85, 86] },
    'EX-11305': { acid: [68, 69], water: [87, 88] },
  };
  const coolers = {};
  for (const [tag, c] of Object.entries(coolerDefs)) {
    const ma = D(c.acid[0]).mass_t_h, mw = D(c.water[0]).mass_t_h;
    const Tai = D(c.acid[0]).T, Tao = D(c.acid[1]).T, Twi = D(c.water[0]).T;
    const Ca = ma * CP_ACID, Cw = mw * CP_WATER, cmin = Math.min(Ca, Cw);
    const cr = cmin / Math.max(Ca, Cw);
    // ε по теплу со стороны кислоты (A8): именно её температуры ведём
    const eps = (Ca * (Tai - Tao)) / (cmin * (Tai - Twi));
    coolers[tag] = { tag, ma0: ma, mw0: mw, Twi0: Twi, ntu0: ntuFromEps(eps, cr), cool: 1 };
  }
  /** Температура кислоты на выходе охладителя */
  function coolAcid(tag, Tai, ma, Twi) {
    const c = coolers[tag];
    const mw = c.mw0 * c.cool;
    if (ma <= 1e-6 || mw <= 1e-6) return Tai;
    const cmin0 = Math.min(c.ma0 * CP_ACID, c.mw0 * CP_WATER);
    const fa = Math.pow(ma / c.ma0, 0.8), fw = Math.pow(mw / c.mw0, 0.8);
    const ua = c.ntu0 * cmin0 * 2 / (1 / fa + 1 / fw) * (1 - (ctl.fault.ua[tag] || 0));   // A3; грязные трубки — меньше
    const Ca = ma * CP_ACID, Cw = mw * CP_WATER;
    const cmin = Math.min(Ca, Cw);
    const eps = epsilon(ua / cmin, cmin / Math.max(Ca, Cw));
    return Tai - (eps * cmin * (Tai - Twi)) / Ca;
  }

  /* ------------------------------------------------------------ башни: тепло */
  // Кислота получает тепло от газа (он охлаждается до температуры входа кислоты,
  // противоток) и от поглощения. Удельное тепло поглощения калибруем по проекту.
  const gasGJ = (inId, outId) => {
    const hIn = Cap.mixH(Cap.composition(D(inId).gas), D(inId).T + 273.15);
    const hOut = Cap.mixH(Cap.composition(D(outId).gas), D(outId).T + 273.15);
    return (hIn - hOut) / 1e6;                                     // ГДж/ч, газ отдаёт
  };
  const towers = {
    dry:  { gasIn: 2,  gasOut: 3,  acidIn: 52, acidOut: 53 },
    abs1: { gasIn: 16, gasOut: 17, acidIn: 60, acidOut: 61 },
    abs2: { gasIn: 22, gasOut: 23, acidIn: 66, acidOut: 67 },
  };
  for (const t of Object.values(towers)) {
    const abs0 = D(t.acidOut).mass_t_h - D(t.acidIn).mass_t_h;     // т/ч поглощено
    const acidGJ = (D(t.acidIn).mass_t_h * CP_ACID * (D(t.acidOut).T - D(t.acidIn).T)) / 1000;
    const gas0 = gasGJ(t.gasIn, t.gasOut);
    t.abs0 = abs0;
    t.qSpec = ((acidGJ - gas0) * 1e6) / abs0;                      // кДж на т поглощённого
    // теплоёмкость потока газа, кДж/(ч·К): тепло газа ∝ (T газа на входе − T кислоты на входе)
    t.cGas = (gas0 * 1e6) / (D(t.gasIn).T - D(t.acidIn).T);
  }
  /** T кислоты на выходе башни. min — т/ч кислоты, abs — т/ч поглощённого. */
  function towerOut(t, Tain, mIn, abs, gasRatio, gasT) {
    if (mIn <= 1e-6) return Tain;
    const qGas = t.cGas * gasRatio * (gasT - Tain);                // кДж/ч
    return Tain + (t.qSpec * abs + qGas) / (mIn * 1000 * CP_ACID);
  }

  /* ------------------------------------------------------------ ёмкости */
  const mkTank = (vol, id) => {
    const M = vol * A.fill * RHO;
    return { vol, M, W: M * (1 - D(id).wt_pct / 100), T: D(id).T };
  };
  const T1 = mkTank(A.vol1, 51);
  T1.T = (Q.p51 * D(51).T + Q.p54 * D(54).T + Q.p63 * D(63).T) / (Q.p51 + Q.p54 + Q.p63);
  const off51 = D(51).T - T1.T;                                    // A9: секция сушки и 1-й абсорбции
const off63 = D(63).T - T1.T;                                    // A9: секция 2-й абсорбции
  const T2 = mkTank(A.vol2, 68);
  const conc = (t) => (t.M > 1e-9 ? (1 - t.W / t.M) * 100 : 0);
  const level = (t) => (t.M / (RHO * t.vol)) * 100;

  // Тепло смешения и разбавления: калибруем по проектной точке, кДж на кг воды
  // (VE-11301, поток 76+77) и кДж на кг крепкой кислоты (VE-11302, поток 64)
  const wmean = (parts) => {
    const m = parts.reduce((a, p) => a + p.m, 0);
    return parts.reduce((a, p) => a + p.m * p.T, 0) / m;
  };
  let qGen1 = 0;                                                   // калибруется ниже
  let qGen2 = 0;
  const Tmix71 = wmean([70, 78].map((i) => ({ m: D(i).mass_t_h, T: D(i).T })));
  const qDil71 = (D(71).mass_t_h * CP_ACID * (D(71).T - Tmix71)) / D(78).mass_t_h;

  /* ------------------------------------------------------------ управления */
  const ctl = {
    sulfur_t_h: Model.DESIGN.sulfur_t_h,
    air_excess: 1,
    pumps: { 'PP-11301': true, 'PP-11302': true, 'PP-11303': true, 'PP-11304': true },
    bypass: null,                                // обвод котла: null — ведёт регулятор TV-11207 (410 °C на 1-й слой), число — вручную
    cwFlow: 1,                                   // оборотная вода 133: расход к проектному (twin/chain.js)
    feedWater: true,                             // идут питательные насосы PP-114.101A/B
    deminWater: true,                            // идут насосы обессоленной воды PP-11305A/B
    cw: { 'EX-11301': 1, 'EX-11302': 1, 'EX-11304': 1, 'EX-11305': 1 },   // доля расхода воды
    cwTemp: 30,
    scrubber: Model.DESIGN.scrubber,
    humidity: 1,                                 // влага воздуха к проектной
    heatRate: null,                              // скорость нагрева печи, °C/ч; null — по регламенту для пуска
    /*
     * Отказы оборудования (twin/faults.js); исправный завод — всё по нулям:
     *   q — износ насосов кислоты, доля потерянной подачи; ua — загрязнение холодильников, доля потерянной теплопередачи;
     *   leak — кислота в воду через трубки холодильника, т/ч; spill — кислота из VE-11301 наружу, т/ч;
     *   boil — вода из труб котла в газ, т/ч; eco — вода из экономайзера 4A в газ, т/ч; feedCap — предел питательных насосов, т/ч;
     *   bypass — доля газа 3-го слоя, которая через неплотный EX-11204 обходит 1-ю абсорбцию; act — остаток активности слоёв;
     *   res — засор газового тракта: [{ upTo — до какого потока PFD давление растёт, r — лишний перепад при проектном расходе, кПа }]
     */
    fault: { q: {}, ua: {}, leak: {}, spill: 0, boil: 0, eco: 0, feedCap: null, bypass: 0, act: [1, 1, 1, 1], res: [] },
    burner: { 'SM-11202': false, 'SM-11203': false },   // пусковые горелки печи и воздухоподогревателя EX-11208 (twin/warm.js)
  };
  const VALVE = { w76: 15, w78: 8, p64: 150, p69: 150 };     // т/ч при 100 % хода
  const ctrl = {
    aic1: Pid.create({ kp: 30, ki: 0.4, dir: -1, sp: 98.5, op: (100 * D(76).mass_t_h) / VALVE.w76 }),
    lic1: Pid.create({ kp: 3, ki: 0.05, dir: -1, sp: 60, op: (100 * D(64).mass_t_h) / VALVE.p64 }),
    aic2: Pid.create({ kp: 30, ki: 0.4, dir: -1, sp: 94.0, op: (100 * D(78).mass_t_h) / VALVE.w78 }),
    lic2: Pid.create({ kp: 3, ki: 0.05, dir: -1, sp: 60, op: (100 * D(69).mass_t_h) / VALVE.p69 }),
  };

  /* ------------------------------------------------------------ газ, воздух и тепловая сеть */
  const T_AIR = D(2).T;                                            // наружный воздух: погоду модель не считает
  // температуры печи и слоёв считаем заново, когда сменился газ или вход сдвинулся на 0,2 °C
  let pathCache = { g: null, key: '', v: null };
  const pathOf = (r, tAir, tIn) => {
    const q = tIn.map((t) => Math.round(t * 5) / 5), ta = Math.round(tAir * 5) / 5, key = ta + '|' + q.join('|');
    if (pathCache.g !== r || pathCache.key !== key) {
      const v = Path.gasPath(r, { tAir: ta, tIn: q }), x = Net.input(r, v);
      const cap = (c, t) => Cap.mixH(c, t + 274.15) - Cap.mixH(c, t + 273.15);          // кДж/(ч·К)
      pathCache = { g: r, key, v, x, C: x.comp.map((c, i) => cap(c, i ? x.out[i - 1] : x.t5)) };
    }
    return pathCache;
  };
  // расчёт газа тяжёлый (равновесие на 4 ступенях): повторяем только если входы изменились
  let solveCache = { key: '', r: null };
  const solveGas = (c) => {
    // ключ квантуется: КПД — 0,1 %, вход ступени — 0,5 °C. Иначе плавный дрейф
    // пересчитывал бы газ на каждом шаге.
    const q = Object.assign({}, c, {
      absorb1: Math.round(c.absorb1 * 1000) / 1000, absorb2: Math.round(c.absorb2 * 1000) / 1000,
      t_in: c.t_in.map((t) => Math.round(t * 2) / 2),
    });
    const key = [q.sulfur_t_h, q.load, q.air_excess, q.absorb1, q.absorb2, q.scrubber].concat(q.t_in, q.activity).join('|');
    if (solveCache.key !== key) solveCache = { key, r: Model.solve(q) };
    return solveCache.r;
  };

  const net = Net.forPlant(D);
  // тепловые запасы: кладка печи, катализатор, вода котла. В проектном режиме стоят на расчётных температурах печи и слоёв
  const T_SAT = D(109).T;
  const warm = (() => {
    const g = Model.solve({ load: 1, t_in: Model.CONV_IN.T_IN }), x = Net.input(g, Path.gasPath(g));
    return Warm.create(x.t5, x.out, T_SAT);
  })();
  const W = warm.state, AIR0 = D(4).gas.wet, C_GAS = AIR0 * Warm.CP_AIR;

  /*
   * Деаэратор DA-114.101 и подогрев обессоленной воды в EX-11303 (PFD лист 3, потоки 101–103, 112–117).
   *   - вода греется теплом кислоты; доля тепла, которую она принимает, — по PFD;
   *   - пар на деаэратор — по балансу тепла: нагреть воду до 135 °C (насыщение при 0,25 МПа минус 4 K, как на PFD). Клапан
   *     PV-114.152 больше 15 т/ч не даёт (шкала FT-114.151) — тогда вода в баке остывает;
   *   - расширитель продувки VE-11401 даёт пар в той же доле от продувки, что на PFD.
   */
  const DEA = { fw: D(103).mass_t_h, dw: D(102).mass_t_h, steam: D(116).mass_t_h, vent: D(117).mass_t_h, flash: D(113).mass_t_h, max: 15, hs: 2732.1 };
  const Q58 = D(58).mass_t_h * (D(58).T - D(59).T), hW = Net.hWater;
  const deaNeed = (fw, vent, t102, t103) => (fw * hW(t103) + vent * DEA.hs - (fw + vent) * hW(t102)) / (DEA.hs - hW(t102));
  const deaK = DEA.steam / deaNeed(DEA.fw, DEA.vent, D(102).T, D(103).T);        // 0,99 — точность баланса PFD
  function deaerator(h, T51, T59, q58) {
    const fw = N0.feed > 0 ? N0.feed : 0, vent = DEA.vent * fw / DEA.fw, a = 1 - Math.exp(-h / 120);
    const dw = ctl.deminWater ? Math.max(0, fw + vent - S.deaSteam) : 0;
    const heat = q58 * (T51 - T59) / Q58;                                         // тепло кислоты к проектному
    const t = dw > 1e-6 ? D(101).T + (D(102).T - D(101).T) * heat * DEA.dw / dw : D(101).T;
    S.demin = dw;
    S.T102 += (Math.min(T51, t) - S.T102) * a;
    const need = dw > 0 ? deaK * deaNeed(fw, vent, S.T102, D(103).T) : 0, got = Math.min(DEA.max, Math.max(0, need));
    S.deaSteam = got; S.vent = vent; S.flash = DEA.flash * (N0.blow || 0) / D(112).mass_t_h;
    // не хватило пара — вода холоднее на недостающее тепло; в баке около 18 т воды (Ø2,2 × 10 м, уровень 800 мм)
    const t103 = D(103).T - (fw > 0 ? (need - got) * (DEA.hs - hW(S.T102)) / (fw * CP_WATER) : 0);
    S.T103 += (t103 - S.T103) * (1 - Math.exp(-h * Math.max(fw, 1) / 3600 / 18));
  }
  const N0 = net.state;

  const S = { t: 0, T1in: net.state.T9, net: net.state, path: null, warm: W, heating: false, air: 1, tHot: null, T3: D(3).T, T4: D(4).T, T17: D(17).T, T23: D(23).T,
    T102: D(102).T, T103: D(103).T, leakWater: 0, demin: DEA.dw, deaSteam: DEA.steam, vent: DEA.vent, flash: DEA.flash, tank1: T1, tank2: T2, last: null, gas: null, flow: null, lostSO3: 0, spill: {} };

  /** Эффективность абсорбции SO3 и сушки (A5) */
  const effAbs = (w, T, on) => (on ? windowEff(w, 98.0, 99.2, 0.06, 0.12) * windowEff(T, 0, 85, 0, 0.004) : 0);
  const effDry = (w, T, on) => (on ? windowEff(w, 93.0, 99.5, 0.05, 0.1) * windowEff(T, 0, 75, 0, 0.004) : 0);

  /** Один внутренний шаг h, с. */
  function sub(h, probe) {
    const hh = h / 3600;
    const on = (tag) => !!ctl.pumps[tag];
    const Tw = ctl.cwTemp;
    const w1 = conc(T1), w2 = conc(T2);
    // пусковой разогрев: серы нет, горит природный газ; воздух берут горелки, конвертер от печи отсечён (HV-11203)
    const heatF = ctl.burner['SM-11202'], heatB = ctl.burner['SM-11203'];
    S.heating = ctl.sulfur_t_h < 1e-6 && ctl.air_excess > 1e-6 && (heatF || heatB);
    if (!S.heating) S.air = ctl.air_excess;
    const gasRatio = S.air;                   // расход газа через башни — это расход воздуха
    const absRatio = S.heating ? 0 : gasRatio;

    const N = net.state;

    // 1. регуляторы читают состояние на начало шага
    const op76 = ctrl.aic1.update(98.5, w1, h);
    const op64 = ctrl.lic1.update(60, level(T1), h);
    const op78 = ctrl.aic2.update(94.0, w2, h);
    const op69 = ctrl.lic2.update(60, level(T2), h);

    // 2. насосы и распределение потоков
    const X = ctl.fault, give = (tag, q) => (on(tag) ? q * (1 - (X.q[tag] || 0)) : 0);
    const q51 = give('PP-11301', Q.p51), q54 = give('PP-11302', Q.p54), q63 = give('PP-11303', Q.p63), q68 = give('PP-11304', Q.p68);
    const q56 = q54 * frac56, q58 = q54 - q56;
    const q64 = Math.min((VALVE.p64 * op64) / 100, q63);           // вывод кислоты 63 → 64
    const q65 = q63 - q64;                                         // остальное на 2-ю абсорбцию
    const q76 = (VALVE.w76 * op76) / 100, q77 = ctl.sulfur_t_h > 1e-6 ? q77d : 0;       // без серы воду в сборник не дают: иначе кислота разбавляется
    const q78 = (VALVE.w78 * op78) / 100;
    const q69 = Math.min((VALVE.p69 * op69) / 100, q68);

    // 3. охладители
    for (const k of Object.keys(ctl.cw)) coolers[k].cool = ctl.cw[k] * ctl.cwFlow;
    coolers['EX-11303'].cool = ctl.deminWater ? S.demin / DEA.dw : 0;
    const T51 = T1.T + off51;
    const T52 = coolAcid('EX-11301', T51, q51, Tw);
    const T57 = coolAcid('EX-11302', T51, q56, Tw);
    const T59 = coolAcid('EX-11303', T51, q58, coolers['EX-11303'].Twi0);   // обессоленная вода, расход — сколько берёт деаэратор
    const T63 = T1.T + off63;
    const T66 = coolAcid('EX-11304', T63, q65, Tw);
    const m60 = q56 + q58;
    const T60 = m60 > 0 ? (q56 * T57 + q58 * T59) / m60 : T51;

    // 4. газ: вход 1-й ступени (с инерцией) и баланс SO2/SO3 с учётом абсорбции
    S.T1in = N.T9;
    const a1 = effAbs(w1, T60, q54 > 0) * Model.DESIGN.absorb1 * (1 - X.bypass);
    const a2 = effAbs(w1, T66, q65 > 0) * Model.DESIGN.absorb2;
    const dryEff = effDry(w1, T52, q51 > 0);
    // воздух от серы не зависит (model.js): load нужен только для серы и влаги в трубе
    const gasIn = { sulfur_t_h: ctl.sulfur_t_h, load: ctl.sulfur_t_h / Model.DESIGN.sulfur_t_h,
      air_excess: S.air, scrubber: ctl.scrubber,
      t_in: [N.T9, N.T11, N.T13, N.T19] };         // входы слоёв — из тепловой сети
    gasIn.activity = W.cat.map((t, i) => Math.round(Conv.activity(i, t) * X.act[i] * 50) / 50);      // слой холоднее зажигания не работает
    let r = solveGas(Object.assign({ absorb1: a1, absorb2: a2 }, gasIn));
    if (r.error) { S.last = { error: r.error }; S.gas = null; return; }

    // 5. башни. Поглощение ограничено концентрацией на выходе ≤ 99,8 %
    const absorbInto = (mIn, wIn, want) => {
      const cap = Math.max(0, (wIn - (1 - PURE) * mIn) / (W_PER_SO3 + (1 - PURE)));
      return Math.min(want, cap);
    };
    const wat = (m, w) => m * (1 - w / 100);
    // сушка: влага воздуха целиком в кислоту
    const h2oAir = ((D(2).gas.H2O / Graph.NM3_KMOL) * M_H2O) / 1000 * gasRatio * ctl.humidity;
    const dryAbs = q51 > 0 ? h2oAir * dryEff : 0;
    const m53 = q51 + dryAbs, W53 = wat(q51, w1) + dryAbs;
    const T53 = towerOut(towers.dry, T52, q51, dryAbs, gasRatio, T_AIR);
    // 1-я абсорбция
    const so3a1 = absorbInto(m60, wat(m60, w1), (r.acid.so3_to_acid1_kmol * M_SO3) / 1000);
    // вода из лопнувших труб котла и экономайзера уходит с газом паром и конденсируется в кислоте башни: 2400 кДж/кг
    // (теплота парообразования при 60–90 °C, IAPWS-IF97, 2283–2358, плюс остывание пара до кислоты)
    const steamIn = (q, m) => (m > 0 && !r.stopped && S.path ? q : 0), wet1 = steamIn(X.boil, m60), wet2 = steamIn(X.eco, q65);
    const m61 = m60 + so3a1 + wet1, W61 = wat(m60, w1) - so3a1 * W_PER_SO3 + wet1;
    const T61 = towerOut(towers.abs1, T60, m60, so3a1, absRatio, N.T16) + (wet1 ? wet1 * 2400 / (m60 * CP_ACID) : 0);
    // 2-я абсорбция
    const so3a2 = absorbInto(q65, wat(q65, w1), (r.acid.so3_to_acid2_kmol * M_SO3) / 1000);
    const m67 = q65 + so3a2 + wet2, W67 = wat(q65, w1) - so3a2 * W_PER_SO3 + wet2;
    const T67 = towerOut(towers.abs2, T66, q65, so3a2, absRatio, N.T22) + (wet2 ? wet2 * 2400 / (q65 * CP_ACID) : 0);
    // что башни не взяли из-за потолка по концентрации, остаётся в газе: считаем
    // газ заново с фактической долей улавливания (1-я башня — на 4-ю ступень,
    // 2-я — в трубу)
    const want1 = (r.acid.so3_to_acid1_kmol * M_SO3) / 1000, want2 = (r.acid.so3_to_acid2_kmol * M_SO3) / 1000;
    S.lostSO3 = want1 - so3a1 + want2 - so3a2;
    if (S.lostSO3 > 1e-6) {
      const a1e = want1 > 1e-9 ? a1 * (so3a1 / want1) : a1;
      const a2e = want2 > 1e-9 ? a2 * (so3a2 / want2) : a2;
      r = solveGas(Object.assign({ absorb1: a1e, absorb2: a2e }, gasIn));
    }

    // 5а. тепловая сеть: газ выходит из башни с температурой кислоты на её верху (противоток; на PFD они равны: потоки 3 и 52,
    // 17 и 60, 23 и 66), нет орошения — с какой вошёл. Печь горит — считаем аппараты, стоит — температуры не ведём
    S.T3 = q51 > 0 ? T52 : T_AIR;
    S.T4 = Net.airOut(D, S.T3, S.air);
    S.T17 = m60 > 0 ? T60 : N.T16;
    S.T23 = q65 > 0 ? T66 : N.T22;
    if (r.stopped || S.heating || ctl.air_excess < 1e-6) {
      // газ через котёл не идёт: разогрев горелками или остывание через изоляцию
      S.path = null; W.gas['SM-11202'] = W.gas['SM-11203'] = 0; S.tHot = null;
      N.steam = N.drum = N.blow = N.feed = N.spray = 0; S.leakWater = 0; S.demin = S.deaSteam = S.vent = S.flash = 0;
      let air = 0, flue = 0;
      // дымовые газы горелки печи идут через котёл в атмосферу (HV-11202 — после котла): вода греется, пар до растопки сбрасывают
      if (S.heating && heatF) { const f = warm.heatFurnace(h, ctl.heatRate); air += f.q; flue = f.C * (f.t - W.water) * net.boilEff(f.C / C_GAS); }
      if (S.heating && heatB) { const b = warm.heatBeds(h); air += b.q; S.tHot = b.t; }
      if (S.heating) S.air = Math.max(0.05, air / AIR0);
      warm.idle(h, { brick: !(S.heating && heatF), cat: !(S.heating && heatB) });
      warm.boiler(h, flue, 0, T_SAT);
    } else {
      // горит сера или идёт один воздух (продувка): выход печи и слоёв — с тепловым запасом кладки и катализатора
      W.gas['SM-11202'] = W.gas['SM-11203'] = 0; S.tHot = null;
      const pc = pathOf(r, S.T4, [N.T9, N.T11, N.T13, N.T19]);
      const t5 = warm.furnace(h, pc.C[0], pc.x.t5), out = warm.beds(h, pc.C.slice(1), pc.x.out);
      const real = { burner: t5, stage1: out[0], stage2: out[1], stage3: out[2], stage4: out[3] };
      S.path = Object.assign({}, pc.v, { points: pc.v.points.map((p) => (real[p.id] == null ? p : Object.assign({}, p, { t: Math.round(real[p.id]), raw: real[p.id] }))) });
      net.step(h, Object.assign({}, pc.x, { t5, out, tw: W.water, t17: S.T17, tFeed: S.T103, bypass: ctl.bypass, feedOn: ctl.feedWater, leak: X.boil }));
      // питательный насос возмещает и утечку, но не больше своей подачи
      S.leakWater = ctl.feedWater ? X.boil + X.eco : 0;
      N.feed += S.leakWater;
      if (X.feedCap != null) N.feed = Math.min(N.feed, X.feedCap);
      if (!N.boiling) warm.boiler(h, N.qBoil, 0, T_SAT);
      deaerator(h, T51, T59, q58);
    }

    // 6. продукт: охладитель EX-11305 и разбавление водой (поток 78 → 71)
    const T69 = coolAcid('EX-11305', T2.T, q68, Tw);
    const q70 = Math.max(0, q68 - q69);
    const m71 = q70 + q78, W71 = wat(q70, w2) + q78;
    const T71 = m71 > 0 ? (q70 * T69 + q78 * D(78).T + (qDil71 * q78) / CP_ACID) / m71 : T69;

    // 7. баланс VE-11301
    const m62 = m53 + m61;
    const T62 = m62 > 0 ? (m53 * T53 + m61 * T61) / m62 : T1.T;
    const in1 = [
      { m: m62, W: W53 + W61, T: T62 }, { m: m67, W: W67, T: T67 },
      { m: q76, W: q76, T: D(76).T }, { m: q77, W: q77, T: D(77).T },
    ];
    const lk = (tag, q) => (q > 0 ? X.leak[tag] || 0 : 0);             // кислота в воду через трубки холодильника
    const lost1 = lk('EX-11301', q51) + lk('EX-11302', q56) + lk('EX-11304', q65) + X.spill;
    const out1 = q51 + q54 + q63 + lost1;
    const din1 = in1.reduce((a, p) => a + p.m, 0);
    const dW1 = in1.reduce((a, p) => a + p.W, 0) - out1 * (T1.W / T1.M);
    const e1 = in1.reduce((a, p) => a + p.m * (p.T - T1.T), 0) * CP_ACID + qGen1 * (q76 + q77);
    if (probe) probe.e1 = e1 - qGen1 * (q76 + q77);
    T1.M += (din1 - out1) * hh;
    T1.W += dW1 * hh;
    T1.T += (e1 * hh) / (Math.max(T1.M, 1) * CP_ACID);

    // 8. баланс VE-11302
    const in2 = [{ m: q64, W: wat(q64, w1), T: T63 }, { m: m71, W: W71, T: T71 }];
    const din2 = in2.reduce((a, p) => a + p.m, 0);
    const out2 = q68 + lk('EX-11305', q68);
    const dW2 = in2.reduce((a, p) => a + p.W, 0) - out2 * (T2.W / T2.M);
    const e2 = in2.reduce((a, p) => a + p.m * (p.T - T2.T), 0) * CP_ACID + qGen2 * q64;
    if (probe) { probe.e2 = e2 - qGen2 * q64; probe.q64 = q64; probe.qw = q76 + q77; }
    T2.M += (din2 - out2) * hh;
    T2.W += dW2 * hh;
    T2.T += (e2 * hh) / (Math.max(T2.M, 1) * CP_ACID);
    // ёмкость не бездонная: лишнее переливается (в проекте это авария)
    for (const [t, k] of [[T1, 'VE-11301'], [T2, 'VE-11302']]) {
      const cap = RHO * t.vol;
      if (t.M > cap) {
        const share = t.W / t.M;
        S.spill[k] = (S.spill[k] || 0) + (t.M - cap);
        t.M = cap; t.W = cap * share;
      }
      t.M = Math.max(t.M, 1e-3);
      t.W = clamp(t.W, 0, t.M);
    }

    S.last = r;
    S.gas = r;
    S.flow = {
      q51, q54, q56, q58, q63, q64, q65, q68, q69, q70, q71: m71, q76, q77, q78,
      m52: q51, m53, m60, m61, m62, m66: q65, m67, so3a1, so3a2, dryAbs,
      // температура потока без расхода не определена: схеме отдаём null, а не «температуру ёмкости»
      T52: tf(T52, q51), T53: tf(T53, q51), T57: tf(T57, q56), T59: tf(T59, q58), T60: tf(T60, m60),
      T61: tf(T61, m60), T62: tf(T62, m62), T63: tf(T63, q63), T66: tf(T66, q65), T67: tf(T67, q65),
      T69: tf(T69, q68), T71: tf(T71, m71),
      w53: m53 > 0 ? (1 - W53 / m53) * 100 : 0, w61: m61 > 0 ? (1 - W61 / m61) * 100 : 0,
      w67: m67 > 0 ? (1 - W67 / m67) * 100 : 0, w71: m71 > 0 ? (1 - W71 / m71) * 100 : 0,
      w1, w2, a1, a2, dryEff, op: { aic1: op76, lic1: op64, aic2: op78, lic2: op69 },
    };
  }

  /* Калибровка тепла смешения/разбавления: в проектной точке ёмкости должны
     стоять на месте. Берём энергию, которую приносят потоки по расчёту (а не
     по числам PFD), и закрываем её тепловыделением на кг воды / крепкой кислоты. */
  {
    const snap = JSON.stringify([T1, T2]);
    const pr = {};
    sub(1e-6, pr);
    qGen1 = -pr.e1 / pr.qw;
    qGen2 = -pr.e2 / pr.q64;
    const [a, b] = JSON.parse(snap);
    Object.assign(T1, a); Object.assign(T2, b); S.t = 0;
  }

  function step(dtSec) {
    let left = dtSec;
    while (left > 1e-9) {
      const h = Math.min(left, 5);
      sub(h);
      left -= h;
      S.t += h;
    }
    return S;
  }

  return {
    state: S, ctl, ctrl, net, coolers, towers, Q, ASSUMPTIONS, params: A,
    conc1: () => conc(T1), conc2: () => conc(T2),
    level1: () => level(T1), level2: () => level(T2),
    /** Уровень сборника вручную, %: масса меняется, крепость и температура остаются */
    setLevel(n, pct) {
      const t = n === 1 ? T1 : T2, k = Math.max(1, Math.min(100, pct)) / Math.max(1e-6, level(t));
      t.M *= k; t.W *= k;
    },
    step, warm,
    /** Кислота сборника доведена до крепости pct (перед пуском серы — регламент, стр. 170: «довести концентрацию до 98,5 %») */
    setConc(pct) { T1.W = T1.M * (1 - pct / 100); },
    /** Завод стоял: печь, катализатор и котёл холодные */
    setCold() {
      warm.setCold();
      for (const k of Object.keys(net.state)) if (/^T\d+$/.test(k)) net.state[k] = Warm.AMB;
      S.T4 = S.T17 = S.T23 = S.T102 = Warm.AMB;
    },
  };
}

const API = { create, epsilon, ntuFromEps, windowEff, ASSUMPTIONS };
if (isNode) module.exports = API;
else self.TwinPlant = API;
})();
