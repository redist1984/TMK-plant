'use strict';
/*
 * Тепловая сеть отделений 112 и 114: газ печи отдаёт тепло котлу, теплообменникам, пароперегревателям и экономайзерам.
 *
 * Раньше температуры после аппаратов (374, 445, 435, 415, 311, 275, 165, 150 °C у газа, 261 и 316 °C у воды и пара) были
 * числами PFD и с режимом не менялись. Теперь каждый аппарат считается методом ε-NTU:
 *   - площадь × коэффициент (UA) берётся из проектной точки PFD WZ-POT-262: потоки 6 и 8, 10–13, 14–19, 20–22, 105–111;
 *   - теплоёмкости газа — twin/heatcap.js (NIST), энтальпии воды и пара — IAPWS-IF97 (таблицы ниже);
 *   - k — сколько тепла газа принимает холодная сторона по PFD (0,95…1,14): расхождение баланса самого PFD не подгоняем.
 * Поэтому в проектном режиме сеть повторяет PFD, а при другой нагрузке отвечает по теплу.
 *
 *   газ:  5 → котёл EX-11201 (6 → 8) + обвод TV-11207 (7) → 9 → слой 1 → 10 → 1B EX-11202 → 11 → слой 2 → 12 →
 *         EX-11203 → 13 → слой 3 → 14 → EX-11204 → 15 → 3A EX-11205 → 16 → 1-я абсорбция → 17 → EX-11204 → 18 →
 *         EX-11203 → 19 → слой 4 → 20 → 4A EX-11206 → 21 → экономайзер 4A EX-11207 → 22 → 2-я абсорбция;
 *   вода: 103 → 3A (107 → 108) и 4A (105 → 106) → барабан 109 → 4A (110) → 1B (111) + впрыск (104).
 *
 * Входы слоёв держат регуляторы, номера клапанов — как у термометров (P&ID 3147-5G112-04 и 3147-5R114-03):
 *   TV-11207 — обвод котла, TV-11209 — обвод 1B по пару, TV-11211 — обвод EX-11203 по холодному газу, TV-11218 — обвод
 *   EX-11204 по холодному газу. На PFD последние три закрыты, поэтому холоднее задания слой удержать можно, пока хватает
 *   клапана, а перегрев они не снимают (кроме TV-11218 на 4-м слое). Впрыск держит пар не выше 450 °C, по PFD — 0 т/ч.
 *
 * Допущения:
 *   N1 — коэффициент теплоотдачи растёт с расходом в степени 0,8; у котла, экономайзеров и перегревателей его задаёт газ,
 *        у газ-газовых аппаратов стороны равноценны;
 *   N2 — предел обвода — отношение сечений линий: газ 1000/2000 мм — 25 %, пар 150/250 мм — 36 %;
 *   N3 — тепловая инерция каждого аппарата 120 с (как A7 в plant.js), настройка регуляторов — по этой же инерции;
 *   N4 — барабан держит температуру насыщения при своём давлении; вода между 3A и 4A делится как на PFD.
 */
(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const Cap = isNode ? require('./heatcap.js') : self.TwinTemps;
  const Model = isNode ? require('./model.js') : self.TwinModel;
  const Path = isNode ? require('./temps.js') : self.TwinGasPath;
  const K = 273.15, TAU = 120;
  const H_GAS = 3216;                      // кДж/кг, пар 370 °C при 0,14 МПа абс. — IAPWS-IF97
  // IAPWS-IF97, кДж/кг: вода при 7,0 МПа абс. и перегретый пар при 6,6 МПа абс.
  const H_WATER = [[0, 6.98], [30, 132.1], [60, 257.0], [75, 319.6], [100, 424.3], [135, 572.2], [150, 636.3], [175, 744.4], [200, 854.6],
    [225, 967.9], [250, 1085.6], [261, 1139.4], [275, 1210.2], [283, 1252.2]];
  const H_STEAM = [[283, 2783.3], [290, 2816.6], [300, 2858.9], [316, 2918.7], [325, 2949.4], [350, 3027.9], [375, 3099.5], [400, 3166.8],
    [425, 3231.4], [450, 3294.0], [475, 3355.4], [500, 3416.0], [550, 3535.4]];
  /** Линейная интерполяция таблицы, за краями — по крайнему отрезку; inv — обратная функция */
  function interp(tab, x, inv) {
    const a = inv ? 1 : 0, b = 1 - a;
    let i = 1;
    while (i < tab.length - 1 && x > tab[i][a]) i++;
    const p = tab[i - 1], q = tab[i];
    return p[b] + (x - p[a]) / (q[a] - p[a]) * (q[b] - p[b]);
  }
  const hWater = (t) => interp(H_WATER, t), hSteam = (t) => interp(H_STEAM, t), tSteam = (h) => interp(H_STEAM, h, true);

  /** ε-NTU, противоток */
  function epsilon(ntu, cr) {
    if (Math.abs(1 - cr) < 1e-9) return ntu / (1 + ntu);
    const e = Math.exp(-ntu * (1 - cr));
    return (1 - e) / (1 - cr * e);
  }
  function ntuOf(eps, cr) {
    let lo = 0, hi = 60;
    for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (epsilon(m, cr) < eps) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  // сторона аппарата: n — расход (газ — кмоль/ч, вода и пар — т/ч), H(t) — энтальпия потока, кДж/ч
  const gasSide = (comp) => ({ n: comp.N2 + comp.O2 + comp.SO2 + comp.SO3 + comp.H2O, H: (t) => Cap.mixH(comp, t + K) });
  const waterSide = (m) => ({ n: m, H: (t) => m * 1000 * hWater(t) });
  const steamSide = (m) => ({ n: m, H: (t) => m * 1000 * hSteam(t) });
  const capOf = (s, a, b) => (Math.abs(a - b) < 0.01 ? (s.H(a + 0.5) - s.H(a - 0.5)) : (s.H(a) - s.H(b)) / (a - b));   // кДж/(ч·К)

  /** Аппарат по проектной точке. mode: 'both' — теплоотдачу задают обе стороны, 'hot' — только газ */
  function exchanger(hot0, Thi, Tho, cold0, Tci, Tco, mode) {
    const q0 = hot0.H(Thi) - hot0.H(Tho), k = (cold0.H(Tco) - cold0.H(Tci)) / q0;
    const Ch = q0 / (Thi - Tho), Cc = q0 / (Tco - Tci), cmin = Math.min(Ch, Cc);
    const ua0 = ntuOf(q0 / (cmin * (Thi - Tci)), cmin / Math.max(Ch, Cc)) * cmin;
    return {
      k, ua0, q0,
      solve(hot, thi, cold, tci) {
        if (!(hot.n > 1e-6) || !(cold.n > 1e-6)) return { tho: thi, tco: tci, q: 0 };
        const fh = Math.pow(hot.n / hot0.n, 0.8), fc = Math.pow(cold.n / cold0.n, 0.8);
        const ua = mode === 'both' ? ua0 * 2 / (1 / fh + 1 / fc) : ua0 * fh;
        let tho = thi - (Thi - Tho) * (thi - tci) / (Thi - Tci), tco = tci + (Tco - Tci) * (thi - tci) / (Thi - Tci), q = 0;
        for (let i = 0; i < 6; i++) {                    // теплоёмкости зависят от температур выхода: сходится за 3–4 прохода
          const ch = capOf(hot, thi, tho), cc = capOf(cold, tco, tci) / k, c = Math.min(ch, cc);
          q = epsilon(ua / c, c / Math.max(ch, cc)) * c * (thi - tci);
          tho = thi - q / ch; tco = tci + q / cc;
        }
        return { tho, tco, q };
      },
    };
  }

  /**
   * @param {function} D номер потока PFD → проектные данные (graph.js)
   * @param {object} ref расчётная проектная точка: { comp — газ после печи и слоёв [0…4] и после 1-й абсорбции, t5, out — выходы слоёв,
   *   steam, feed, blow — т/ч }. UA калибруется по ней, чтобы разница модели слоёв с PFD (1 °C) не сдвигала сеть
   */
  function create(D, ref) {
    const T = (id) => D(id).T, tSat = T(109);
    const G = ref.comp.map(gasSide), Ga = gasSide(ref.after1);
    const split = D(105).mass_t_h / (D(105).mass_t_h + D(107).mass_t_h);       // доля воды на экономайзер 4A
    const f0 = D(7).mass_t_h / D(5).mass_t_h;                                  // обвод котла по PFD
    const boilNtu = Math.log((ref.t5 - tSat) / (T(8) - tSat));
    const X = {
      b1: exchanger(G[1], ref.out[0], T(11), steamSide(ref.steam), T(110), T(111), 'hot'),
      hx3: exchanger(G[2], ref.out[1], T(13), Ga, T(18), T(19), 'both'),
      hx4: exchanger(G[3], ref.out[2], T(15), Ga, T(17), T(18), 'both'),
      e3a: exchanger(G[3], T(15), T(16), waterSide(ref.feed * (1 - split)), T(107), T(108), 'hot'),
      s4a: exchanger(G[4], ref.out[3], T(21), steamSide(ref.steam), tSat, T(110), 'hot'),
      e4a: exchanger(G[4], T(21), T(22), waterSide(ref.feed * split), T(105), T(106), 'hot'),
    };
    const mixIn = (g, f, t5, t8) => Cap.TfromH(g, f * Cap.mixH(g, t5 + K) + (1 - f) * Cap.mixH(g, t8 + K)) - K;
    const SP = [mixIn(ref.comp[0], f0, ref.t5, T(8)), T(11), T(13), T(19)], SP_STEAM = T(111);
    const MAX = { 'TV-11207': 0.25, 'TV-11209': 0.36, 'TV-11211': 0.25, 'TV-11218': 0.25 };
    // усиление интегральных регуляторов: 1 / (4·τ·G), G — сколько градусов даёт полный обвод; без перерегулирования
    const KI = { 'TV-11207': 1 / (4 * TAU * 700), 'TV-11209': 1 / (4 * TAU * 160), 'TV-11211': 1 / (4 * TAU * 90), 'TV-11218': 1 / (4 * TAU * 240) };

    const S = { T8: T(8), T9: SP[0], T11: T(11), T13: T(13), T15: T(15), T16: T(16), T18: T(18), T19: T(19), T21: T(21), T22: T(22),
      T106: T(106), T108: T(108), T110: T(110), T111: T(111), spray: 0,
      valve: { 'TV-11207': f0, 'TV-11209': 0, 'TV-11211': 0, 'TV-11218': 0 } };

    // тепло, которое газ отдаёт котлу, → пар: доля k — по балансу барабана PFD (потоки 106, 108, 109, 112)
    const boilHeat = (g, f, t5, t8) => (1 - f) * (Cap.mixH(g, t5 + K) - Cap.mixH(g, t8 + K));     // кДж/ч
    const blowShare = ref.blow / ref.steam;
    const hSat = hSteam(tSat), hDrum = hWater(tSat);
    const perSteam = (tEco) => 1000 * (hSat + blowShare * hDrum - (1 + blowShare) * hWater(tEco));  // кДж на т пара
    const kBoil = ref.steam * perSteam(split * T(106) + (1 - split) * T(108)) / boilHeat(ref.comp[0], f0, ref.t5, T(8));

    /**
     * Шаг сети.
     * @param {number} h с; @param {object} p { comp, after1, t5, out — газ сейчас; t17 — газ после 1-й абсорбции; tFeed — питательная
     *   вода; bypass — ручной обвод котла или null (регулятор); feedOn === false — питательные насосы стоят; tw — вода в котле, °C:
   *   холоднее насыщения — котёл греется и пара не даёт (twin/warm.js); leak — течь труб котла в газ, т/ч }
     */
    function step(h, p) {
      const a = 1 - Math.exp(-h / TAU), V = S.valve;
      const lag = (k, v) => { S[k] += (v - S[k]) * a; };
      const reg = (tag, err) => { V[tag] = clamp(V[tag] + KI[tag] * err * h, 0, MAX[tag]); };
      reg('TV-11207', SP[0] - S.T9); reg('TV-11209', SP[1] - S.T11); reg('TV-11211', SP[2] - S.T13); reg('TV-11218', S.T19 - SP[3]);
      if (p.bypass != null) V['TV-11207'] = p.bypass;
      const g = p.comp.map(gasSide), ga = gasSide(p.after1), part = (s, k) => ({ n: s.n * k, H: (t) => s.H(t) * k });
      const f = V['TV-11207'];

      const water = p.feedOn !== false;                  // нет питания — котёл выпаривает свой запас, экономайзеры сухие

      // котёл: кипящая вода при постоянной температуре
      const r8 = g[0].n * (1 - f) / (G[0].n * (1 - f0));
      const tw = p.tw == null ? tSat : p.tw;
      const t8 = r8 > 1e-6 ? tw + (p.t5 - tw) * Math.exp(-boilNtu * Math.pow(r8, -0.2)) : tw;
      lag('T8', t8); lag('T9', mixIn(p.comp[0], f, p.t5, S.T8));
      S.qBoil = kBoil * boilHeat(p.comp[0], f, p.t5, t8);
      S.boiling = tw >= tSat - 0.01 && S.qBoil > 0;
      // вода, вытекшая в газ, испаряется в нём и отбирает тепло у пара (H_GAS — перегретый пар в газе за котлом)
      const drum = !S.boiling ? 0 : Math.max(0, (kBoil * boilHeat(p.comp[0], f, p.t5, S.T8) - (p.leak || 0) * 1000 * (H_GAS - hDrum)) / (water ? perSteam(split * S.T106 + (1 - split) * S.T108) : 1000 * (hSat - hDrum)));

      // пар: перегреватели 4A и 1B, обвод TV-11209, впрыск питательной воды
      const xs = V['TV-11209'];
      const s4 = X.s4a.solve(g[4], p.out[3], steamSide(drum), tSat);
      lag('T21', s4.tho); lag('T110', s4.tco);
      const s1 = X.b1.solve(g[1], p.out[0], steamSide(drum * (1 - xs)), S.T110);
      lag('T11', s1.tho);
      const hMix = (1 - xs) * hSteam(s1.tco) + xs * hSteam(S.T110), hMax = hSteam(SP_STEAM);
      // десятые доли градуса — не повод открывать клапан впрыска
      S.spray = water && hMix > hSteam(SP_STEAM + 0.5) ? drum * (hMix - hMax) / (hMax - hWater(p.tFeed)) : 0;
      lag('T111', S.spray > 0 ? SP_STEAM : tSteam(hMix));

      // газ-газовые теплообменники: холодный газ после 1-й абсорбции греется к 4-му слою
      const x3 = V['TV-11211'], x4 = V['TV-11218'];
      const e4 = X.hx4.solve(g[3], p.out[2], part(ga, 1 - x4), p.t17);
      lag('T15', e4.tho); lag('T18', (1 - x4) * e4.tco + x4 * p.t17);
      const e3 = X.hx3.solve(g[2], p.out[1], part(ga, 1 - x3), S.T18);
      lag('T13', e3.tho); lag('T19', (1 - x3) * e3.tco + x3 * S.T18);

      // экономайзеры; вода не закипает: выше насыщения не греется
      const feed = water ? drum * (1 + blowShare) : 0;
      const w3 = X.e3a.solve(g[3], S.T15, waterSide(feed * (1 - split)), p.tFeed);
      const w4 = X.e4a.solve(g[4], S.T21, waterSide(feed * split), p.tFeed);
      lag('T16', w3.tho); lag('T108', Math.min(tSat, w3.tco));
      lag('T22', w4.tho); lag('T106', Math.min(tSat, w4.tco));
      S.steam = drum + S.spray;                          // пар в коллектор, т/ч
      S.drum = drum; S.blow = drum * blowShare; S.feed = feed + S.spray;
      return S;
    }
    return { state: S, step, exchangers: X, SP, MAX, kBoil,
      /** Доля тепла, которую газ отдаёт воде котла; r — расход к проектному */
      boilEff: (r) => 1 - Math.exp(-boilNtu * Math.pow(Math.max(r, 0.01), -0.2)) };
  }

  /* ---------------------------------------------- общее для plant.js и «Двойника» */
  /** Газ после печи и слоёв, кмоль/ч; за 1-й абсорбцией — без уловленного SO3. r — результат model.js */
  function gasStates(r) {
    const N2 = r.gas.n2_burner_nm3, st = r.stages.map((x) => Cap.composition({ SO2: x.so2_out, SO3: x.so3_out, O2: x.o2, N2 }));
    const after1 = Object.assign({}, st[2], { SO3: Math.max(0, st[2].SO3 - r.acid.so3_to_acid1_kmol) });
    return { comp: [Cap.composition({ SO2: r.gas.so2_burner_nm3, SO3: r.gas.so3_burner_nm3, O2: r.gas.o2_burner_nm3, N2 })].concat(st), after1 };
  }
  const rawT = (gp, id) => gp.points.find((p) => p.id === id).raw;
  const outs = (gp) => [1, 2, 3, 4].map((i) => rawT(gp, 'stage' + i));
  /** Газ и температуры печи и слоёв → вход шага сети */
  const input = (r, gp) => Object.assign(gasStates(r), { t5: rawT(gp, 'burner'), out: outs(gp) });
  /** Сеть, откалиброванная по проектному режиму. D — потоки PFD */
  function forPlant(D) {
    const g = Model.solve({ load: 1, t_in: Model.CONV_IN.T_IN });
    return create(D, Object.assign(input(g, Path.gasPath(g)), { steam: D(111).mass_t_h, feed: D(103).mass_t_h, blow: D(112).mass_t_h }));
  }
  /** Воздух после воздуходувки, °C: политропное сжатие, показатель — из PFD (потоки 3 и 4: 65 → 125 °C при −5,5 → 48,5 кПа изб.,
      политропный КПД выходит 0,78); k — расход воздуха к проектному, давления — по его квадрату */
  function airOut(D, t3, k) {
    const P0 = 101.325, a = D(3), b = D(4);
    const n = Math.log((b.T + K) / (a.T + K)) / Math.log((P0 + b.p_kpa) / (P0 + a.p_kpa));
    return (t3 + K) * Math.pow((P0 + b.p_kpa * k * k) / (P0 + a.p_kpa * k * k), n) - K;
  }
  /**
   * Установившийся режим для вкладки «Двойник»: сеть и конверсия слоёв сходятся вместе.
   * @param {function} solve (tIn) → результат model.js при таких входах слоёв; @param {number} air — воздух к проектному
   * @returns {object|null} { tIn, tAir, steam, blow } или null, если печь не горит
   */
  function steady(D, solve, air) {
    const net = forPlant(D), N = net.state, tAir = airOut(D, D(3).T, air);
    let r = null, was = null;
    for (let i = 0; i < 400; i++) {
      const tIn = [N.T9, N.T11, N.T13, N.T19];
      if (!was || tIn.some((t, j) => Math.abs(t - was[j]) > 1)) { r = solve(tIn); was = tIn; }
      if (!r || r.error || r.stopped) return null;
      net.step(60, Object.assign(input(r, Path.gasPath(r, { tAir, tIn })), { t17: D(17).T, tFeed: D(103).T, bypass: null }));
      if (i > 20 && [N.T9, N.T11, N.T13, N.T19].every((t, j) => Math.abs(t - tIn[j]) < 0.02)) break;
    }
    return { tIn: [N.T9, N.T11, N.T13, N.T19], tAir, steam: N.steam, blow: N.blow };
  }

  const API = { create, forPlant, steady, input, airOut, exchanger, gasSide, waterSide, steamSide, hWater, hSteam, epsilon };
  if (isNode) module.exports = API;
  else self.TwinHeatNet = API;
})();
