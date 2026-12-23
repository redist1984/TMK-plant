'use strict';
// IIFE: файл подключается и как модуль Node (проверки), и как обычный <script>.
(function () {
/*
 * Живые значения для вкладки «Процесс».
 *
 * Сам расчёт ведут twin/plant.js (кислота, охладители, обвод котла, ПИД),
 * twin/model.js (газ), twin/heat.js (пар) и twin/temps.js (температуры слоёв).
 * Этот модуль их не заменяет: он только раскладывает их результат по потокам
 * и аппаратам графа (twin/graph.js) и к КАЖДОМУ числу прикладывает источник:
 *
 *   calc    — посчитано моделью, меняется вместе с процессом;
 *   scaled  — проектное значение, пропорциональное нагрузке (влага воздуха);
 *   design  — проектное значение PFD, моделью не пересчитывается;
 *   none    — потока нет или данных нет: число не выдумывается.
 *
 * Так на схеме видно, что настоящая физика, а что — «держится по проекту».
 * Модуль ничего не знает про DOM.
 */

const isNode = typeof module !== 'undefined' && module.exports;
const Graph = isNode ? require('../twin/graph.js') : self.TwinGraph;
const Plant = isNode ? require('../twin/plant.js') : self.TwinPlant;
const Model = isNode ? require('../twin/model.js') : self.TwinModel;
const Heat = isNode ? require('../twin/heat.js') : self.TwinHeat;
const Melt = isNode ? require('../twin/melt.js') : self.TwinMelt;
const Feed = isNode ? require('../twin/feed.js') : self.TwinFeed;

const NM3 = Graph.NM3_KMOL;
const M_H2O = Graph.M_GAS.H2O;
const CP_ACID = 1.45, CP_WATER = 4.186;          // как в plant.js (допущение A1)
const STACK_MAX_MG = 300;                         // норма на выброс SO2, проект
const CONV_MIN = 99.8;                            // гарантированная конверсия, проект

// Какое поле S.flow даёт расход, температуру и концентрацию потока кислоты.
const ACID = {
  51: ['q51', 'T51', 'w1'], 52: ['m52', 'T52', 'w1'], 53: ['m53', 'T53', 'w53'],
  54: ['q54', 'T51', 'w1'], 56: ['q56', 'T51', 'w1'], 57: ['q56', 'T57', 'w1'],
  58: ['q58', 'T51', 'w1'], 59: ['q58', 'T59', 'w1'], 60: ['m60', 'T60', 'w1'],
  61: ['m61', 'T61', 'w61'], 62: ['m62', 'T62', null], 63: ['q63', 'T63', 'w1'],
  64: ['q64', 'T63', 'w1'], 65: ['q65', 'T63', 'w1'], 66: ['m66', 'T66', 'w1'],
  67: ['m67', 'T67', 'w67'], 68: ['q68', 'T68', 'w2'], 69: ['q69', 'T69', 'w2'],
  70: ['q70', 'T69', 'w2'], 71: ['q71', 'T71', 'w71'],
  76: ['q76', null, null], 77: ['q77', null, null], 78: ['q78', null, null],
};
// Охладители: поток кислоты на входе/выходе и поток воды (для теплового баланса воды)
const COOLERS = {
  'EX-11301': { water: [81, 82], acidIn: 'T51', acidOut: 'T52', q: 'q51' },
  'EX-11302': { water: [83, 84], acidIn: 'T51', acidOut: 'T57', q: 'q56' },
  'EX-11304': { water: [85, 86], acidIn: 'T63', acidOut: 'T66', q: 'm66' },
  'EX-11305': { water: [87, 88], acidIn: 'T68', acidOut: 'T69', q: 'q68' },
};
const WATER_OF = { 81: 'EX-11301', 82: 'EX-11301', 83: 'EX-11302', 84: 'EX-11302', 85: 'EX-11304', 86: 'EX-11304', 87: 'EX-11305', 88: 'EX-11305' };

function create(pfd, opt) {
  const o = opt || {};
  const graph = Graph.build(pfd);
  let plant = Plant.create(graph, o.plant);
  // склад жидкой серы: расход на печь идёт из него, а не с ползунка
  let feed = Feed.create(o.feed);
  const D = (id) => graph.streams.get(String(id)).design;
  const DES = Model.DESIGN;

  // Смещения секций VE-11301 от средней температуры (допущение A9 в plant.js):
  // считаем так же, чтобы температура потоков 51/54/63 совпадала с проектом.
  const Qd = { p51: D(51).mass_t_h, p54: D(54).mass_t_h, p63: D(63).mass_t_h };
  const T1d = (Qd.p51 * D(51).T + Qd.p54 * D(54).T + Qd.p63 * D(63).T) / (Qd.p51 + Qd.p54 + Qd.p63);
  const off51 = D(51).T - T1d, off63 = D(63).T - T1d;

  const hist = new Map();                       // тег → [[t, v]]
  let lastSample = -1e9;
  const SAMPLE_S = o.sampleEvery || 60;         // модельных секунд между точками
  const HIST_MAX = 720;
  const events = [];
  const alarmState = new Map();                 // id → {active, since}

  /* ----------------------------------------------------------- производные */
    const flow = () => plant.state.flow;
  const gas = () => plant.state.gas;
  const ok = () => !!(flow() && gas() && !gas().error);

  function temp(k) {
    const F = flow();
    if (k === 'T51') return plant.state.tank1.T + off51;
    if (k === 'T63') return F.T63;
    if (k === 'T68') return plant.state.tank2.T;
    return F[k];
  }
  // plant.js отдаёт один и тот же расчёт температур, пока входы не изменились, — кэшируем по нему
  let gpCache = { g: null, v: {} }, htCache = { g: null, v: null };
  function gasPoints() {
    const g0 = plant.state.path;
    if (gpCache.g === g0) return gpCache.v;
    const m = {};
    if (g0 && !g0.stopped) g0.points.forEach((p) => { m[p.id] = p; });
    gpCache = { g: g0, v: m };
    return m;
  }
  function heat() {
    const g0 = gas(), N = plant.state.net, st = N.steam;           // пар — по балансу тепловой сети
    if (htCache.g === g0 && htCache.st === st) return htCache.v;
    let v = null;
    try { v = Heat.solve(g0, { steam_t_h: st, blowdown_t_h: N.blow }); } catch (e) { v = null; }
    htCache = { g: g0, st, v };
    return v;
  }

  /**
   * Состав газового потока, нм3/ч. По топологии, а не по номеру в чужой таблице.
   * Воздух берём из того, что реально посчитала модель (кислород в печи плюс
   * сгоревший), а не из нагрузки: model.js держит воздух проектным, пока не
   * меняют избыток воздуха, поэтому на 70 % серы кислорода в печи больше.
   */
  function gasComp(id) {
    const g = gas(), F = flow();
    const st = g.stages, n2 = g.gas.n2_burner_nm3, d = D(id).gas;
    const airO2 = g.gas.o2_burner_nm3 + g.gas.so2_burner_nm3 + 1.5 * g.gas.so3_burner_nm3;
    const airRatio = airO2 / D(2).gas.O2;
    const h2oAir = D(2).gas.H2O * airRatio * plant.ctl.humidity;      // влага воздуха
    const h2oLeft = h2oAir * (1 - (F ? F.dryEff : 1));                // что не осушила башня
    const so3Abs1 = g.acid.so3_to_acid1_kmol * NM3;
    const so3Abs2 = g.acid.so3_to_acid2_kmol * NM3;
    const h2oDown = d.H2O * airRatio + (id >= 3 && id <= 23 ? h2oLeft : 0);
    const mk = (SO2, SO3, O2, f) => {
      const k = f == null ? 1 : f;
      return { SO2: SO2 * k, SO3: Math.max(0, SO3) * k, O2: O2 * k, N2: n2 * k, H2O: h2oDown * k };
    };
    if (id === 1 || id === 2) return { SO2: 0, SO3: 0, O2: airO2, N2: n2, H2O: h2oAir };
    if (id === 3 || id === 4) return { SO2: 0, SO3: 0, O2: airO2, N2: n2, H2O: h2oLeft };
    // газ печи делится между котлом и обводом котла (J-5): 6 и 8 — котёл, 7 — обвод
    const bp = plant.state.net.valve['TV-11207'];
    if (id === 5 || id === 9) return mk(g.gas.so2_burner_nm3, g.gas.so3_burner_nm3, g.gas.o2_burner_nm3);
    if (id === 6 || id === 8) return mk(g.gas.so2_burner_nm3, g.gas.so3_burner_nm3, g.gas.o2_burner_nm3, 1 - bp);
    if (id === 7) return mk(g.gas.so2_burner_nm3, g.gas.so3_burner_nm3, g.gas.o2_burner_nm3, bp);
    if (id === 10 || id === 11) return mk(st[0].so2_out, st[0].so3_out, st[0].o2);
    if (id === 12 || id === 13) return mk(st[1].so2_out, st[1].so3_out, st[1].o2);
    if (id >= 14 && id <= 16) return mk(st[2].so2_out, st[2].so3_out, st[2].o2);
    if (id >= 17 && id <= 19) return mk(st[2].so2_out, st[2].so3_out - so3Abs1, st[2].o2);
    if (id >= 20 && id <= 22) return mk(st[3].so2_out, st[3].so3_out, st[3].o2);
    if (id === 23) return mk(st[3].so2_out, st[3].so3_out - so3Abs2, st[3].o2);
    if (id === 24) return { SO2: g.stack.so2_nm3, SO3: g.stack.so3_nm3, O2: st[3].o2, N2: n2, H2O: D(24).gas.H2O * airRatio * scrub().evap };
    return null;
  }
  /**
   * Щелочная очистка TW-11304: сухой газ после 2-й абсорбции испаряет воду и остывает почти до мокрого термометра.
   * Баланс: Cг·(T − Tм) = r·x(Tм). По балансу для 80 °C выходит чуть выше PFD (27 °C) — разница постоянная и вычтена.
   */
  const wetBulb = (t) => {
    let lo = 0, hi = Math.max(1, t);
    for (let i = 0; i < 40; i++) {
      const m = (lo + hi) / 2, pw = 0.6112 * Math.exp(17.62 * m / (243.12 + m)), x = pw / (P_ATM_KPA - pw);   // моль воды на моль газа
      if (CP_GAS * (t - m) > R_WATER * x) lo = m; else hi = m;
    }
    return (lo + hi) / 2;
  };
  const P_ATM_KPA = 101.325, CP_GAS = 30, R_WATER = 43800;          // кДж/(кмоль·К) у азота с кислородом; теплота испарения, кДж/кмоль
  const WB0 = wetBulb(D(23).T);
  let scCache = { t: null, v: null };
  const scrub = () => {
    const t = Math.round(plant.state.T23 * 10) / 10;
    if (scCache.t !== t) { const w = wetBulb(t); scCache = { t, v: { T: D(24).T + w - WB0, evap: Math.max(0, (t - w) / (D(23).T - WB0)) } }; }
    return scCache.v;
  };
  // Температура газа: печь и слои — по теплу реакций, остальное — тепловая сеть (twin/heatnet.js, plant.js)
  const NET_T = { 8: 'T8', 11: 'T11', 13: 'T13', 15: 'T15', 16: 'T16', 18: 'T18', 19: 'T19', 21: 'T21', 22: 'T22' };
  const AIR_T = { 3: 'T3', 4: 'T4', 17: 'T17', 23: 'T23' };
  const GAS_T = { 5: 'burner', 6: 'burner', 7: 'burner', 10: 'stage1', 12: 'stage2', 14: 'stage3', 20: 'stage4' };

  /* ----------------------------------------------------------- потоки */
  /**
   * Всё про поток: расход, температура, давление, концентрация/состав и откуда
   * каждое число. design — проектные значения PFD для сравнения.
   */
  /** Давление насыщения, МПа абс. — обратная к tsat (IAPWS-IF97) */
  const psat = (t) => { let lo = 1e-3, hi = 10; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (Melt.tsat(m) < t) lo = m; else hi = m; } return (lo + hi) / 2; };
  function stream(id) {
    const sid = String(id), s = graph.streams.get(sid);
    if (!s) return null;
    const d = s.design;
    const out = {
      id: sid, phase: s.phase, name: s.name, from: s.from, to: s.to, external: s.external || null,
      design: { mass: d.mass_t_h, T: d.T, p: d.p_kpa != null ? d.p_kpa : null, wt: d.wt_pct != null ? d.wt_pct : null, gas: d.gas || null,
        pm: d.p_mpa != null ? d.p_mpa : null },
      // pm — давление воды и пара, МПа (PFD лист 3); у газа давление p — кПа изб.
      mass: null, T: null, p: null, pm: null, wt: null, comp: null, nm3: null,
      src: { mass: 'design', T: 'design', p: 'design', pm: 'design', wt: 'design', comp: 'none' }, note: null,
    };
    // по умолчанию — проект
    out.mass = d.mass_t_h; out.T = d.T; out.p = out.design.p; out.pm = out.design.pm; out.wt = out.design.wt;
    if (!ok()) { out.src = { mass: 'none', T: 'none', p: 'none', wt: 'none', comp: 'none' }; out.mass = null; out.T = null; return out; }
    const F = flow(), ctl = plant.ctl;
    const live = (k, v, src) => { out[k] = v; out.src[k] = v == null ? 'none' : (src || 'calc'); };

    if (ACID[sid]) {
      const [qk, tk, wk] = ACID[sid];
      const q = F[qk];
      live('mass', q);
      if (tk) live('T', q > 1e-6 ? temp(tk) : null);
      else out.src.T = 'design';
      if (wk) live('wt', q > 1e-6 ? (wk === 'w1' ? plant.conc1() : wk === 'w2' ? plant.conc2() : F[wk]) : null);
      return out;
    }
    if (WATER_OF[sid]) {                               // охлаждающая вода: расход — доля клапана
      const tag = WATER_OF[sid], c = COOLERS[tag], share = ctl.cw[tag] * ctl.cwFlow;
      const isIn = sid === String(c.water[0]);
      const mw = D(c.water[0]).mass_t_h * share;
      live('mass', mw, 'scaled');
      if (isIn) live('T', mw > 1e-6 ? ctl.cwTemp : null, 'scaled');
      else {
        // тепло, снятое с кислоты, нагревает воду (A8: считаем по стороне кислоты)
        const qa = F[c.q], dT = temp(c.acidIn) - temp(c.acidOut);
        const duty = qa > 1e-6 ? qa * CP_ACID * dT : 0;           // т/ч·кДж/(кг·К)·К
        live('T', mw > 1e-6 ? ctl.cwTemp + duty / (mw * CP_WATER) : null);
      }
      return out;
    }
    if (s.phase === 'gas') {
      const comp = gasComp(Number(sid));
      if (comp) {
        const wet = comp.SO2 + comp.SO3 + comp.O2 + comp.N2 + comp.H2O;
        out.comp = comp; out.src.comp = 'calc';
        out.nm3 = wet;
        live('mass', Graph.gasMass(comp), 'calc');
        // влага — проект × нагрузка, значит сумма не чисто расчётная
        if (Number(sid) >= 5) out.src.mass = 'scaled';
        // Давление: избыточное давление в точке тракта — это сумма потерь до трубы,
        // а потери на трении при турбулентном течении растут как квадрат расхода.
        // Поэтому p = p_PFD · (воздух / воздух_PFD)²: весь газ тракта идёт от одной
        // воздуходувки, и расходы во всех потоках меняются вместе с воздухом.
        if (out.design.p != null) {
          const a = gasComp(4), aw = a ? a.O2 + a.N2 + a.H2O : null, aw0 = D(4).gas.wet;
          if (aw != null && aw0 > 0) {
            const k2 = Math.pow(aw / aw0, 2);
            // засор ниже по тракту: до него давление выше на лишний перепад (twin/faults.js)
            const more = Number(sid) >= 4 ? ctl.fault.res.reduce((x, f) => x + (Number(sid) <= f.upTo ? f.r : 0), 0) : 0;
            live('p', (out.design.p + more) * k2, 'scaled');
          }
        }
        const pk = GAS_T[sid], P = gasPoints();
        if (sid === '9') live('T', plant.state.T1in);
        else if (pk && P[pk] && P[pk].computed) {
          live('T', P[pk].t);
          if (P[pk].suspect) out.note = 'suspect';
        } else if (gas().stopped) live('T', null);
        else if (NET_T[sid]) live('T', plant.state.net[NET_T[sid]]);
        else if (AIR_T[sid]) live('T', plant.state[AIR_T[sid]]);
        else if (sid === '24') live('T', scrub().T);
        // разогрев горелками: воздух идёт до печи (потоки 1–4); стоит воздуходувка — газа нет нигде
        if (!plant.state.path && !(plant.state.heating && Number(sid) <= 4)) { live('mass', 0); live('T', null); out.nm3 = 0; if (plant.state.heating && out.p != null) live('p', 0); }
      }
      return out;
    }
    if (sid === '50') {                                // жидкая сера в печь — это и есть управление
      live('mass', ctl.sulfur_t_h);
      if (ctl.sulfur_t_h < 1e-6) live('T', null);
      return out;
    }
    const P = plant.state, N = P.net;
    if (sid === '73') {                                // вода на щелочную очистку — сколько испарил газ
      const a = gasComp(2);
      live('mass', !plant.state.path ? 0 : d.mass_t_h * scrub().evap * a.N2 / D(2).gas.N2);
      return out;
    }
    // пар и питательная вода котла
    const h = heat();
    const off = !!h && (h.stopped || !(h.steam_t_h > 1e-6));     // нет серы — нет тепла и пара
    if (h && !off) {
      const on = ctl.feedWater, cap = ctl.fault.feedCap, need = h.feedwater_t_h + P.leakWater, fw = !on ? 0 : cap == null ? need : Math.min(cap, need), a = D(105).mass_t_h, b = D(107).mass_t_h;
      // давление: коллектор 6,4 МПа держит регулятор PIC-11407 (HV-11404), выше по потоку — плюс потери PFD по квадрату расхода
      const ks = Math.pow(h.steam_t_h / D(111).mass_t_h, 2), kw = Math.pow(fw / D(103).mass_t_h, 2);
      const pm = (id) => D(id).p_mpa, p109 = pm(111) + (pm(109) - pm(111)) * ks, pEco = p109 + (pm(108) - pm(109)) * kw;
      if (sid === '104') { live('mass', on ? N.spray : 0); live('T', P.T103); return out; }
      if (sid === '109' || sid === '110' || sid === '111') {
        live('mass', sid === '111' ? h.steam_t_h : h.steam_t_h - (N.spray || 0));
        if (sid === '109') live('T', Melt.tsat(p109 + Melt.P_ATM)); else live('T', sid === '110' ? N.T110 : N.T111);
        live('pm', sid === '109' ? p109 : sid === '110' ? pm(111) + (pm(110) - pm(111)) * ks : pm(111));
        return out;
      }
      if (sid === '103') {
        // насос держит паспортный напор (A4); стоит — в коллекторе давление деаэратора
        live('mass', fw); live('T', P.T103); live('pm', on ? pm(103) : pm(117));
        return out;
      }
      if (/^10[5-8]$/.test(sid)) {
        const eco = sid === '106' || sid === '108', share = sid < '107' ? a / (a + b) : b / (a + b);
        live('mass', Math.max(0, fw - (on ? N.spray || 0 : 0)) * share);
        live('T', !on ? null : eco ? N['T' + sid] : P.T103);
        live('pm', eco ? pEco : pEco + (pm(107) - pm(108)) * kw);
        return out;
      }
      if (sid === '112') { live('mass', h.blowdown_t_h); return out; }
      if (sid === '101' || sid === '102') { live('mass', P.demin); if (sid === '102') live('T', P.T102); return out; }
      // деаэратор и расширитель продувки: баланс тепла в plant.js
      if (/^(113|114|115|116|117)$/.test(sid)) {
        live('mass', { 113: P.flash, 114: h.blowdown_t_h - P.flash, 115: Math.max(0, P.deaSteam - P.flash), 116: P.deaSteam, 117: P.vent }[sid]);
        // пар на входе и выпар — насыщенные: 139 °C при 0,25 МПа; вода в баке холоднее на 4 K. Остыла вода — упало и давление
        if (sid === '116' || sid === '117') {
          const dT = D(103).T - P.T103;
          if (sid === '117' && dT > 0.05) { live('T', d.T - dT); live('pm', Math.max(0, psat(d.T - dT) - Melt.P_ATM)); }
          else { live('T', d.T); live('pm', out.pm); }
        }
        return out;
      }
    } else if (off && /^(101|102|103|104|105|106|107|108|109|110|111|112|113|114|115|116|117)$/.test(sid)) {
      // котёл остановлен: расходов нет; давление в барабане и паропроводах моделью
      // не считается — показывать проектное было бы неправдой
      live('mass', 0); live('T', null); out.pm = null;
      // барабан: вода с тепловым запасом (twin/warm.js), давление — насыщение при её температуре
      if (sid === '109') { live('T', P.warm.water); live('pm', Math.max(0, psat(P.warm.water) - Melt.P_ATM)); }
      return out;
    }
    return out;                                         // проект: моделью не пересчитывается
  }

  /* ----------------------------------------------------------- аппараты */
  const R = (k, ru, uz, v, unit, src, dig) => ({ k, ru, uz, v, unit, src: v == null ? 'none' : (src || 'calc'), dig: dig == null ? 1 : dig });

  /** Показания аппарата (то, что рисуется под ним и в карточке). */
  function node(tag) {
    const rows = [];
    if (!ok()) return { tag, rows, running: null };
    const F = flow(), g = gas(), S = plant.state, ctl = plant.ctl, P = gasPoints();
    const pump = (p) => (ctl.pumps[p] ? 1 : 0);
    let running = null;
    switch (tag) {
      case 'VE-11301':
        rows.push(R('lvl', 'Уровень', 'Sath', plant.level1(), '%', 'calc', 0));
        rows.push(R('conc', 'Концентрация', 'Konsentratsiya', plant.conc1(), '%', 'calc', 2));
        rows.push(R('T', 'Температура', 'Harorat', S.tank1.T, '°C', 'calc', 1));
        break;
      case 'VE-11302':
        rows.push(R('lvl', 'Уровень', 'Sath', plant.level2(), '%', 'calc', 0));
        rows.push(R('conc', 'Концентрация', 'Konsentratsiya', plant.conc2(), '%', 'calc', 2));
        rows.push(R('T', 'Температура', 'Harorat', S.tank2.T, '°C', 'calc', 1));
        break;
      case 'FU-11201':
        rows.push(R('T', 'Газ на выходе', 'Chiqishdagi gaz', P.burner && P.burner.computed ? P.burner.t : null, '°C', 'calc', 0));
        rows.push(R('S', 'Сера', 'Oltingugurt', ctl.sulfur_t_h, 'т/ч', 'calc', 2));
        running = ctl.sulfur_t_h > 1e-6;
        break;
      case 'RE-11201':
        ['stage1', 'stage2', 'stage3', 'stage4'].forEach((k, i) => {
          rows.push(R('T' + (i + 1), (i + 1) + '-я ступень, выход', (i + 1) + '-bosqich, chiqish', P[k] && P[k].computed ? P[k].t : null, '°C', 'calc', 0));
        });
        rows.push(R('T1in', 'Вход 1-й ступени', '1-bosqich kirishi', S.T1in, '°C', 'calc', 0));
        rows.push(R('conv', 'Конверсия общая', 'Umumiy konversiya', g.conversion, '%', 'calc', 2));
        break;
      case 'BO-11301': {
        const c = gasComp(4);
        rows.push(R('q', 'Воздух', 'Havo', c ? (c.O2 + c.N2 + c.H2O) : null, 'нм³/ч', 'scaled', 0));
        running = ctl.sulfur_t_h > 1e-6;
        break;
      }
      case 'TW-11301':
        rows.push(R('eff', 'Осушка', 'Quritish', F.dryEff * 100, '%', 'calc', 0));
        rows.push(R('abs', 'Влаги в кислоту', 'Kislotaga namlik', F.dryAbs, 'т/ч', 'calc', 2));
        break;
      case 'TW-11302':
        rows.push(R('eff', 'Улавливание SO₃', 'SO₃ ushlash', F.a1 * 100, '%', 'calc', 0));
        rows.push(R('so3', 'SO₃ в кислоту', 'SO₃ kislotaga', F.so3a1, 'т/ч', 'calc', 1));
        break;
      case 'TW-11303':
        rows.push(R('eff', 'Улавливание SO₃', 'SO₃ ushlash', (F.a2 / (DES.absorb2 || 1)) * 100, '%', 'calc', 0));
        rows.push(R('so3', 'SO₃ в кислоту', 'SO₃ kislotaga', F.so3a2, 'т/ч', 'calc', 2));
        break;
      case 'TW-11304':
        rows.push(R('sc', 'Щёлочная очистка', 'Ishqoriy tozalash', ctl.scrubber * 100, '%', 'calc', 0));
        break;
      case 'SK-11301':
        rows.push(R('so2', 'SO₂ в трубе', 'Quvurdagi SO₂', g.stack.so2_mg, 'мг/нм³', 'calc', 0));
        rows.push(R('so3', 'SO₃ в трубе', 'Quvurdagi SO₃', g.stack.so3_mg, 'мг/нм³', 'calc', 0));
        break;
      case 'EX-11201': {
        const h = heat();
        rows.push(R('steam', 'Пар 6,4 МПа', 'Bug‘ 6,4 MPa', h && !h.stopped ? h.steam_t_h : null, 'т/ч', 'calc', 1));
        rows.push(R('bp', 'Обвод котла', 'Qozon aylanib o‘tishi', plant.state.net.valve['TV-11207'] * 100, '%', 'calc', 1));
        break;
      }
      case 'DA-11401': {
        const h = heat();
        rows.push(R('fw', 'Питательная вода', 'Ozuqa suvi', h && !h.stopped ? h.feedwater_t_h : null, 'т/ч', 'calc', 1));
        break;
      }
      case 'PP-11301': case 'PP-11302': case 'PP-11303': case 'PP-11304':
        running = !!pump(tag);
        break;
      default:
        if (COOLERS[tag]) {
          const c = COOLERS[tag];
          rows.push(R('To', 'Кислота на выходе', 'Chiqishdagi kislota', F[c.q] > 1e-6 ? temp(c.acidOut) : null, '°C', 'calc', 1));
          rows.push(R('cw', 'Вода, доля клапана', 'Suv, klapan ulushi', ctl.cw[tag] * 100, '%', 'scaled', 0));
        }
    }
    return { tag, rows, running };
  }

  /* ----------------------------------------------------------- тревоги */
  /** Тревоги по физическим границам, а не придуманным уставкам. */
  function limits() {
    if (!ok()) return [];
    const g = gas(), F = flow(), S = plant.state;
    const L = [];
    const add = (id, on, ru, uz, why) => L.push({ id, active: !!on, ru, uz, why });
    add('stack', g.stack.so2_mg > STACK_MAX_MG, 'SO₂ в трубе выше нормы ' + STACK_MAX_MG + ' мг/нм³', 'Quvurdagi SO₂ ' + STACK_MAX_MG + ' mg/nm³ dan yuqori', 'проект: норма на выброс');
    add('conv', g.conversion < CONV_MIN && plant.ctl.sulfur_t_h > 1e-6, 'Конверсия ниже гарантированной ' + CONV_MIN + ' %', 'Konversiya kafolatlangan ' + CONV_MIN + ' % dan past', 'проект: гарантия');
    add('so3', g.stack.so3_mg > 100, 'SO₃ в трубе: кислотный туман', 'Quvurda SO₃: kislota tumani', 'абсорбция не берёт SO₃');
    add('spill1', (S.spill['VE-11301'] || 0) > 1e-6, 'Переполнение VE-11301', 'VE-11301 to‘lib ketdi', 'уровень выше ёмкости');
    add('spill2', (S.spill['VE-11302'] || 0) > 1e-6, 'Переполнение VE-11302', 'VE-11302 to‘lib ketdi', 'уровень выше ёмкости');
    add('hot', F.T60 != null && F.T60 > 85, 'Кислота на 1-ю абсорбцию горячее 85 °C', '1-absorbsiyaga kislota 85 °C dan issiq', 'допущение A5: окно улавливания');
    add('stock', feed.level() < Feed.LOW, 'Низкий уровень жидкой серы в VE-12201', 'VE-12201 da suyuq oltingugurt darajasi past', 'допущение F2: предел 10 %');
    add('starve', feed.state.flow_t_h < feed.state.demand_t_h - 1e-6, 'Горелка получает меньше серы, чем задано', 'Gorelka belgilanganidan kam oltingugurt olmoqda', 'склад пуст: расход равен приходу плавления');
    add('lost', S.lostSO3 > 1e-3, 'Башни не берут весь SO₃: потолок по концентрации', 'Minoralar SO₃ ni to‘liq olmayapti', 'концентрация кислоты ≥ 99,8 %');
    return L;
  }
  function updateAlarms() {
    for (const a of limits()) {
      const prev = alarmState.get(a.id);
      if (a.active && !(prev && prev.active)) {
        alarmState.set(a.id, { active: true, since: plant.state.t, ru: a.ru, uz: a.uz, why: a.why, ack: false });
        events.push({ t: plant.state.t, kind: 'alarm', id: a.id, ru: a.ru, uz: a.uz });
      } else if (!a.active && prev && prev.active) {
        prev.active = false;
        events.push({ t: plant.state.t, kind: 'clear', id: a.id, ru: a.ru, uz: a.uz });
      }
    }
    if (events.length > 200) events.splice(0, events.length - 200);
  }
  const activeAlarms = () => [...alarmState.entries()].filter(([, a]) => a.active).map(([id, a]) => Object.assign({ id }, a));

  /* ----------------------------------------------------------- время */
  function sample() {
    if (!ok()) return;
    const g = gas(), S = plant.state, F = flow();
    const put = (k, v) => {
      if (v == null || !isFinite(v)) return;
      if (!hist.has(k)) hist.set(k, []);
      const a = hist.get(k);
      a.push([S.t, v]);
      if (a.length > HIST_MAX) a.shift();
    };
    put('stock', feed.levelPct()); put('so2', g.stack.so2_mg); put('conv', g.conversion); put('T1in', S.T1in);
    put('conc1', plant.conc1()); put('conc2', plant.conc2());
    put('lvl1', plant.level1()); put('lvl2', plant.level2());
    put('Tk1', S.tank1.T); put('Tk2', S.tank2.T); put('prod', F.q64);
    const h = heat(); if (h && !h.stopped) put('steam', h.steam_t_h);
  }
  /** Продвинуть модель на dtSec модельных секунд. */
  function step(dtSec) {
    let left = Math.max(0, dtSec);
    const chunk = Math.max(SAMPLE_S, 5);
    while (left > 1e-9) {
      const h = Math.min(left, chunk);
      feed.step(h);
      plant.ctl.sulfur_t_h = feed.state.flow_t_h;
      plant.step(h);
      left -= h;
      if (plant.state.t - lastSample >= SAMPLE_S - 1e-9) { lastSample = plant.state.t; sample(); }
      updateAlarms();
    }
  }
  function reset() {
    plant = Plant.create(graph, o.plant);
    feed = Feed.create(o.feed);
    hist.clear(); alarmState.clear(); events.length = 0; lastSample = -1e9;
    sample(); updateAlarms();
  }

  /* ----------------------------------------------------------- сценарии */
  const SCENARIOS = {
    design: { ru: 'Проектный режим', uz: 'Loyiha rejimi' },
    load70: { ru: 'Нагрузка 70 %', uz: 'Yuklama 70 %' },
    pp3: { ru: 'Стоп насоса 2-й абсорбции', uz: '2-absorbsiya nasosi to‘xtadi' },
    pp2: { ru: 'Стоп насоса 1-й абсорбции', uz: '1-absorbsiya nasosi to‘xtadi' },
    cw0: { ru: 'Потеря охлаждающей воды', uz: 'Sovituvchi suv yo‘qoldi' },
    bypass: { ru: 'Обвод котла 10 %', uz: 'Qozon aylanishi 10 %' },
    humid: { ru: 'Влажность воздуха ×1,6', uz: 'Havo namligi ×1,6' },
    melt0: { ru: 'Остановка плавления (111)', uz: 'Eritish to‘xtadi (111)' },
    lowstock: { ru: 'Малый запас серы, плавление стоит', uz: 'Oltingugurt zaxirasi kam, eritish to‘xtagan' },
  };
  function scenario(name) {
    if (name === 'design') { reset(); return; }
    const c = plant.ctl;
    if (name === 'load70') feed.state.demand_t_h = DES.sulfur_t_h * 0.7;
    if (name === 'melt0') feed.state.melt_t_h = 0;
    if (name === 'lowstock') { feed.setFill(0.12); feed.state.melt_t_h = 0; }
    if (name === 'pp3') c.pumps['PP-11303'] = false;
    if (name === 'pp2') c.pumps['PP-11302'] = false;
    if (name === 'cw0') Object.keys(c.cw).forEach((k) => { c.cw[k] = 0; });
    if (name === 'bypass') c.bypass = 0.10;
    if (name === 'humid') c.humidity = 1.6;
  }

  sample(); updateAlarms();

  return {
    graph, get plant() { return plant; }, get ctl() { return plant.ctl; }, get feed() { return feed; }, DES,
    stream, node, heat, limits, activeAlarms, events, step, reset, scenario, SCENARIOS,
    series: (k) => hist.get(k) || [],
    time: () => plant.state.t,
    ok, ASSUMPTIONS: Plant.ASSUMPTIONS.concat(Feed.ASSUMPTIONS),
    LIMIT: { stack: STACK_MAX_MG, conv: CONV_MIN },
  };
}

const API = { create, ACID, COOLERS };
if (isNode) module.exports = API;
else self.ProcessLive = API;
})();
