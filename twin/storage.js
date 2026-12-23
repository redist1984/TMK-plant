'use strict';
/*
 * Модель отделения 122 — склад жидкой серы.
 *
 * Физика:
 *   - резервуар VE-12201: Ø18 м, H=12 м → площадь 254 м², объём ~3050 м³;
 *   - температура серы держится паром через змеевик: 135…145 °C
 *     (регламент §4.1.2: оптимум вязкости), пар 0,5 МПа, 158 °C;
 *   - бак очищенной серы VE-12202: 4500×3500×2000, змеевик 0,5 МПа;
 *   - конденсатный бак VE-12203: V=16,8 м³, вода 95 °C;
 *   - перекачка: насосы очищенной серы Q=13 м³/ч, H=80 м (паспорт).
 *
 * Опорные точки — из перечня 5G122-06 и регламента; остальное считается
 * от расхода и нагрева.
 */
(function () {
  const DESIGN = {
    dTank: 18,          // м, диаметр резервуара
    hTank: 12,          // м, высота
    tSulfur: 140,       // °C, рабочая температура серы
    tSteam: 158,        // °C, пар 0,5 МПа в змеевике
    tCond: 95,          // °C, конденсатный бак при паре 158 °C — паспорт TE-12207 (3147-5N122-03, л. 6)
    qPump: 13,          // м³/ч, насос очищенной серы
    qCond: 3,           // м³/ч, конденсатный насос
    rho: 1792,          // кг/м³
    cp: 0.75,           // кДж/(кг·К)
    k: 0.12,            // кВт/(м²·К), теплоотдача змеевик → сера
    fCoil: 60,          // м², поверхность змеевика (оценка по габариту бака)
    q: 20.48,           // т/ч (PFD поток 50), приход серы из 111
    tIn: 140,           // °C, сера с плавления 111 — рабочая температура (регламент §4.1.2)
    kT: 50,             // кВт/К, усиление регулятора температуры по пару (настройка модели, не проектное число)
  };

  function create(opt) {
    const o = opt || {};
    const st = {
      level: o.level != null ? o.level : 0.6,
      t: DESIGN.tSulfur,
      steam: 1,
      running: true,      // подача на печь: работает PP-12201A или B
      pumps: { 'PP-12201A': true, 'PP-12202A': true },   // B — резервные (регламент п. 4.2.2)
      inflow: DESIGN.q,   // т/ч, приход серы (twin/chain.js подставляет расход с плавления)
      outflow: DESIGN.q,  // т/ч, подача на печь
      ext: false,         // уровень ведёт модель линии (twin/feed.js), а не этот модуль
      tick: 0, tSteam: DESIGN.tSteam,
    };

    function solve() {
      const area = Math.PI * Math.pow(DESIGN.dTank / 2, 2);
      const volume = area * DESIGN.hTank;
      const mass = volume * st.level * DESIGN.rho / 1000;   // т
      // тепло, которое может отдать змеевик при текущей температуре
      const qTransfer = DESIGN.k * DESIGN.fCoil * Math.max(0, st.tSteam - st.t);
      // приходящая сера — жидкая с плавления 111 при рабочей температуре, а не холодная (20 °C):
      // раньше нагрев считался от 20 °C, змеевика не хватало, и сера «остывала» до упора 125 °C
      // за сутки модели — тревоги TIA-12201…12205 L в установившемся режиме (замечание 11.11.2026)
      const qNeed = st.inflow * 1000 / 3600 * DESIGN.cp * (st.t - DESIGN.tIn);
      // регулятор температуры (клапан пара на змеевик) держит рабочую температуру, но не больше,
      // чем отдаст поверхность змеевика. Потерь в среду в модели нет: их величины в документах нет
      const qCoil = Math.max(0, Math.min(qTransfer, qNeed + DESIGN.kT * (DESIGN.tSulfur - st.t)));
      return { area, volume, mass, qTransfer, qNeed, qCoil, level: st.level, temp: st.t };
    }

    function byTag(tag) {
      // чужой тег (TE-PP11301, TIE4200…) — не наш прибор: раньше на него отвечали числом «по шаблону»
      if (!/^[A-Z]+-122/.test(tag)) return null;
      const r = solve();
      const kind = (/^([A-Z]+)/.exec(tag) || [])[1] || 'LT';
      const tail = tag.replace(/^[A-Z]+-122/, '');
      // номер прибора в отделении: LT-12303 → 3 (раньше бралась первая цифра «0» и все
      // уровни показывали резервуар, а LT-12303/4 выходили за свою шкалу)
      const num = Number((/^(\d+)/.exec(tail) || [])[1] || 1);

      if (kind === 'LT' || kind === 'LS') {
        // уровень резервуара VE-12201 (LT-12201A/B). LT-12202 (бак очищенной серы) и LT-12203
        // (бак конденсата) — шкала 0…2000 мм, их баланса в модели нет: «нет данных», а не уровень резервуара
        if (num !== 1) return null;
        const h = r.level * DESIGN.hTank * 1000;
        return Math.round(h);
      }
      if (kind === 'TE' || kind === 'TV' || kind === 'TIC') {
        if (num === 4) return st.tSteam;
        // бак конденсата: паспортные 95 °C, пока на обогрев идёт пар; остыл пар — остывает и конденсат (воздух 36 °C, PFD поток 1)
        if (num === 7) return 36.2 + (DESIGN.tCond - 36.2) * Math.max(0, st.tSteam - 36.2) / (DESIGN.tSteam - 36.2);
        if (num === 6) return null;      // газовая фаза VE-12202: модели бака нет (раньше — сера + 5 °C без источника)
        return Math.round(st.t * 10) / 10;
      }
      // FT-12201 — пар на обогрев склада: потери тепла резервуаров в документах не даны, а числа расходятся (паспорт
      // 1600 м³/ч ≈ 5,2 т/ч, регламент 1112 м³/ч ≈ 3,6 т/ч) — «нет данных». Раньше — 1,5 т/ч без источника
      if (kind === 'FT') return null;
      // CT-12203A/B — электропроводность конденсата (3147-5G122-05: CIT-12203A/B на коллекторе SC-12220).
      // Модели качества конденсата нет: «нет данных». Раньше число шло от уровня серы в резервуаре
      // (0,8 + 0,4·уровень ≈ 1 мкСм/см) — без источника, и блокировка I-12203 (≥ 0,3) срабатывала при пуске
      if (kind === 'CT') return null;
      if (kind === 'LV' || kind === 'CSV' || kind === 'HV') return st.steam > 0 ? 100 : 0;
      return null;
    }

    function get(key) {
      if (typeof key === 'string' && key.indexOf('tag:') === 0) return byTag(key.slice(4));
      if (typeof key === 'string' && key.indexOf('l:') === 0) return Math.round(st.level * DESIGN.hTank * 1000);
      const r = solve();
      const map = { 't:sulfur': r.temp, 'l:tank': Math.round(r.level * DESIGN.hTank * 1000),
        'f:pump': st.running ? DESIGN.qPump : 0, 'f:in': st.inflow, 'f:out': st.outflow };
      return map[key] != null ? map[key] : null;
    }

    return {
      get,
      step() {
        const dt = 1;
        const area = Math.PI * Math.pow(DESIGN.dTank / 2, 2);
        if (!st.ext) {
          // без связи с линией: баланс в м³ (т/ч ÷ ρ), раньше т/ч и м³/ч смешивались
          const rhoT = DESIGN.rho / 1000;
          const dV = (st.inflow - st.outflow) / rhoT / 3600;    // м³/с
          st.level += dV / (area * DESIGN.hTank) * dt;
          st.level = Math.max(0.05, Math.min(0.95, st.level));
        }
        // температура: тепло змеевика минус нагрев приходящей серы
        const r = solve();
        st.t += ((r.qCoil - r.qNeed) / 4000) * 0.35 * dt;
        st.t = Math.max(115, Math.min(Math.max(DESIGN.tSteam, st.tSteam), st.t));   // ниже плавления сера твёрдая, выше пара не нагреть
        st.tick += 1;
      },
      /** Связь с линией (twin/chain.js): уровень — доля 0…1, расходы — т/ч. */
      couple(o) {
        if (o.level != null) { st.level = Math.max(0, Math.min(1, o.level)); st.ext = true; }
        if (o.inflow != null) st.inflow = Math.max(0, o.inflow);
        if (o.outflow != null) st.outflow = Math.max(0, o.outflow);
        if (o.tSteam != null) st.tSteam = o.tSteam;      // насыщенный пар после PV-11105 (111), IAPWS-IF97
      },
      setLevel(v) { st.level = Math.max(0, Math.min(1, v)); },
      level() { return st.level; },
      /** Насосы по тегу: PP-12201A/B — сера на печь, PP-12202A/B — конденсат VE-12203. */
      setRunning(k, v) {
        if (k && /^PP-122/.test(k)) {
          st.pumps[k] = !!v;
          st.running = !!(st.pumps['PP-12201A'] || st.pumps['PP-12201B']);
        } else st.running = !!v;
      },
      isRunning(k) { return k && /^PP-122/.test(k) ? !!st.pumps[k] : st.running; },
      solve,
    };
  }

  const API = { create, DESIGN };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinStorage = API;
})();
