'use strict';
/*
 * Модель отделения 123 — склад серной кислоты.
 *
 * Физика:
 *   - приход кислоты из 113: 66,5 т/ч товарной кислоты 94 % (PFD поток 69; это 62,5 т/ч в пересчёте на 100 %);
 *   - резервуары VE-12301A/B — вертикальные с фиксированной крышей;
 *   - подземный резервуар VE-12302 Ø4000×2350 → объём ≈ 29,5 м³;
 *   - насосы подачи PP-12301A/B, разгрузки PP-12302A/B, сточных вод PP-12303;
 *   - наливные стояки SM-12301A/B: DN150, 50 м³/ч, 98,5 %, 40 °C (перечень);
 *   - уровень в резервуаре — баланс прихода и отгрузки.
 *
 * Узел налива — по P&ID 3147-5G123-03 и регламенту, п. 4.2.8 (стр. 21):
 *   - PP-12301A → SA-12320 → SA-12323 → FIT-12301A → задвижка → кран-труба A;
 *     PP-12301B → SA-12322 → SA-12324 → FIT-12301B → задвижка → кран-труба B;
 *     между линиями A и B — перемычка с ручной задвижкой;
 *   - PP-12302A/B (подземный резервуар VE-12302) → SA-12325 → FIT-12301C → задвижка →
 *     кран-труба C, после задвижки ответвление SA-12326 в бак VE-11301 (отд. 113);
 *     с нагнетания PP-12302B — SA-12327 → FIT-12301D → задвижка → кран-труба D;
 *   - VE-12302 стоит в контуре циркуляции «хранилище → VE-12302 → PP-12302A/B → хранилище»
 *     (регламент: один из насосов постоянно в работе), поэтому налив C/D — из хранилища,
 *     а уровень VE-12302 в модели постоянный;
 *   - все задвижки налива на листе ручные, без тегов. Расход есть только при работающем
 *     насосе своей линии и открытой задвижке; по умолчанию задвижки закрыты.
 */
(function () {
  const DESIGN = {
    inflow: 66.5,      // т/ч, товарная кислота 94 % из 113, PFD поток 69
    rho: 1807.4,       // кг/м³, PFD поток 69 (94 %, 40 °C)
    qLoad: 50,         // м³/ч, наливной стояк (перечень SM-12301A)
    vTank: 2 * 6330,   // м³, VE-12301A/B: 2 шт. по 6330 м³ (регламент, перечень, стр. 219); уровень у них общий
    hTank: 14000,      // мм, высота H = 14 м (там же); шкала LT-12301A/B 0…14 000 мм (таблица DCS)
    vUnder: 29.5,      // м³, подземный Ø4000×2350
    tAcid: 40,         // °C, температура налива (перечень)
    qPump: 50,         // м³/ч, PP-12301A/B и PP-12302A/B (регламент, перечень оборудования, стр. 220–221)
  };

  function create(opt) {
    const o = opt || {};
    // inflow — приход кислоты, т/ч (twin/chain.js даёт 66,5 × нагрузку линии);
    // ship — идёт ли отгрузка: работает насос подачи PP-12301A или B.
    const st = { level: o.level != null ? o.level : 0.55, t: DESIGN.tAcid, tick: 0,
      inflow: DESIGN.inflow,
      // PP-12303 стоит: «Постоянный сброс производственных сточных вод отсутствует» (регламент)
      pumps: { 'PP-12301A': true, 'PP-12302A': true, 'PP-12303': false },
      // ручные задвижки (доля открытия 0…1): кран-трубы A–D, ветка SA-12326 (LE), перемычка A–B (LAB),
      // выход хранилищ A/B. Налив — операция оператора: по умолчанию кран-трубы закрыты.
      valves: { LA: 0, LB: 0, LC: 0, LD: 0, LE: 0, LAB: 0, OUT_A: 0, OUT_B: 1 } };

    /** Расходы по линиям налива, м³/ч (FIT-12301A…D), E — из них в VE-11301 по SA-12326. */
    function flows() {
      const v = st.valves, P = st.pumps, q = DESIGN.qLoad, Qp = DESIGN.qPump;
      const has = st.level > 0.05;                                      // в хранилище есть кислота
      const src = has && (v.OUT_A > 0.1 || v.OUT_B > 0.1);              // открыт выход хотя бы одного хранилища
      const a = src && P['PP-12301A'] ? 1 : 0, b = src && P['PP-12301B'] ? 1 : 0;
      let A = q * v.LA, B = q * v.LB;                                   // сколько берёт открытая кран-труба
      if (v.LAB > 0.1) {                                                // перемычка открыта: оба насоса на обе линии
        const dem = A + B, k = dem > 0 ? Math.min(1, Qp * (a + b) / dem) : 0; A *= k; B *= k;
      } else { A = Math.min(A, Qp * a); B = Math.min(B, Qp * b); }
      const n2 = has ? (P['PP-12302A'] ? 1 : 0) + (P['PP-12302B'] ? 1 : 0) : 0;
      let C = q * v.LC, D = q * v.LD;
      const dem2 = C + D, k2 = dem2 > 0 ? Math.min(1, Qp * n2 / dem2) : 0; C *= k2; D *= k2;
      // доля в VE-11301 = открытие задвижки ветки: при заправке бака кран-труба C закрыта своей арматурой (допущение)
      return { A, B, C, D, E: C * v.LE, out: A + B + C + D };
    }

    function solve() {
      const inflowV = st.inflow * 1000 / DESIGN.rho;          // м³/ч
      const fl = flows(), outV = fl.out;                      // м³/ч, отгрузка — насос в работе и открыта задвижка
      const levelM3 = st.level * DESIGN.vTank;
      return {
        inflow: st.inflow,
        inflowV,
        outV, flows: fl,
        level: st.level,
        levelMm: Math.round(st.level * DESIGN.hTank),
        t: st.t,
      };
    }

    function byTag(tag) {
      // чужой тег (TE-PP11301, TIE4200…) — не наш прибор: раньше на него отвечали числом «по шаблону»
      if (!/^[A-Z]+-123/.test(tag)) return null;
      const r = solve();
      const kind = (/^([A-Z]+)/.exec(tag) || [])[1] || 'LT';
      const tail = tag.replace(/^[A-Z]+-123/, '');
      // номер прибора в отделении: LT-12303 → 3 (раньше бралась первая цифра «0» и все
      // уровни показывали резервуар, а LT-12303/4 выходили за свою шкалу)
      const num = Number((/^(\d+)/.exec(tail) || [])[1] || 1);
      if (kind === 'LT' || kind === 'LS') {
        // подземный сборник VE-12302 и бак стоков VE-12303: баланса в документах нет — «нет данных»
        // (раньше — половина бака и формула от уровня хранилища)
        if (num === 3 || num === 4) return null;
        return r.levelMm;
      }
      if (kind === 'FT') {                                             // FIT-12301A…D — своя линия; общий тег DCS «A/B/C/D» — сумма
        const ln = (/^FT-12301([A-D])$/.exec(tag) || [])[1];
        return Math.round((ln ? r.flows[ln] : r.outV) * 10) / 10;
      }
      if (kind === 'TE' || kind === 'TV') return r.t;
      // PP-12301A/B, PP-12302A/B — рабочий A + резервный B: «один из насосов P-12302A/B
      // должен постоянно находиться в работе» (регламент, п. 4.2.8, стр. 21)
      // тока по паспорту нет — показание «в работе / стоит», а не придуманные амперы
      if (kind === 'PP') return st.pumps[tag] ? 1 : 0;
      return null;
    }

    function get(key) {
      if (typeof key === 'string' && key.indexOf('tag:') === 0) return byTag(key.slice(4));
      if (typeof key === 'string' && key.indexOf('l:') === 0) return Math.round(st.level * DESIGN.hTank);
      const r = solve();
      const map = { 'l:tank': r.levelMm, 'f:in': r.inflow, 'f:out': r.outV, 't:acid': r.t };
      return map[key] != null ? map[key] : null;
    }

    return {
      get,
      step() {
        const dt = 1;
        st.tick += 1;
        const r = solve();
        const dV = (r.inflowV - r.outV) / 3600;              // м³/с
        st.level += dV / DESIGN.vTank * dt;
        st.level = Math.max(0.05, Math.min(0.95, st.level));
      },
      /** Ручная задвижка узла налива: id — LA, LB, LC, LD, LE, LAB, OUT_A, OUT_B; v — доля 0…1. */
      setValve(id, v) { if (id in st.valves) st.valves[id] = Math.max(0, Math.min(1, +v || 0)); },
      valves() { return Object.assign({}, st.valves); },
      flows,
      setLevel(v) { st.level = Math.max(0, Math.min(1, v)); },
      level() { return st.level; },
      solve,
      /** Насосы склада по тегу; без тега — склад в целом (работает непрерывно). */
      isRunning(tag) { return tag && /^PP-123/.test(tag) ? !!st.pumps[tag] : true; },
      setRunning(tag, v) {
        if (!tag || !/^PP-123/.test(tag)) return;
        st.pumps[tag] = !!v;
      },
      /** Связь с линией (twin/chain.js): приход кислоты, т/ч, и состояние насосов склада (резерв B ведёт приложение). */
      couple(o) {
        if (o.inflow != null) st.inflow = Math.max(0, o.inflow);
        if (o.pumps) for (const t in o.pumps) if (/^PP-123/.test(t)) st.pumps[t] = !!o.pumps[t];
      },
      DESIGN,
    };
  }

  const API = { create, DESIGN };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinAcidStore = API;
})();
