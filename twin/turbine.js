'use strict';
/*
 * Модель отделения 115 — паровая турбина и выработка электроэнергии.
 *
 * Физика:
 *   - пар на турбину — весь пар паросборного коллектора из модели линии (FT-11404 и FT-11501 стоят на одной трубе);
 *     без связи с линией — 82 т/ч (регламент 81,8); 6,4 МПа изб., 450 °C (PFD поток 111). Решение 18 в docs/resheniya-dvoinik.md;
 *   - отбор пара 0,8 МПа изб. (регламент, стр. 209: 0,9 ± 0,1 МПа абс.). 0,49 МПа и 158 °C — это поток
 *     115 PFD, пар на деаэратор после редуцирования; в самом отборе 233 °C (руководство турбины);
 *   - конденсатор: охлаждение оборотной водой 28/36 °C, давление 8 кПа абс. и ~42 °C
 *     (руководство турбины 0-1004-586C-0000-00, ч. 1);
 *   - мощность — тепловой баланс линии (twin/heat.js); без связи N = m·Δh·η, Δh ≈ 0,9 МДж/кг (оценка);
 *   - маслосистема не считается: нормы для блокировок — twin/ilk-signals.js.
 *
 * Опорные точки — из паспортов 114/115 и 3D-модели; остальное считается
 * от нагрузки, а не задаётся числом.
 */
(function () {
  const DESIGN = {
    steam: 82,          // т/ч
    pIn: 6.4,           // МПа изб., PFD поток 111
    tIn: 450,           // °C, PFD поток 111
    pExtr: 0.8,         // МПа изб., отбор турбины
    tExtr: 233,         // °C, номинальный режим, руководство турбины (при 435 °C на входе)
    // отбор горячее или холоднее вслед за паром на входе: расширение 6,4 → 0,8 МПа изб. при КПД 0,72 (из точки 435 → 233 °C),
    // IAPWS-IF97: 380 → 187, 400 → 204, 435 → 233, 450 → 245, 470 → 262 °C
    tNom: 435, dExtr: 0.83,
    dh: 0.9,            // МДж/кг, срабатываемый перепад при отборе
    eta: 0.82,          // внутренний КПД турбины
    pCond: 0.008,       // МПа абс. в конденсаторе, руководство турбины
    tCond: 42,          // °C, выхлоп и конденсат, руководство турбины
    hotwell: 600,       // мм, конденсатосборник, норма руководства турбины
    tCoolIn: 28,        // °C, оборотная вода
    tCoolOut: 36,       // °C
    // пар в конденсаторе горячее обратной воды на 7,3 K: 42 °C по паспорту при 5000 м³/ч воды (twin/basins.js, R2: 28 → 34,7 °C)
    dtCond: 7.3,
  };

  /** Давление насыщения воды, МПа абс.: формула Магнуса, 0…100 °C, погрешность до 1,5 % (сверка с NIST — sources.selftest) */
  const psat = (t) => 6.112e-4 * Math.exp(17.62 * t / (243.12 + t));
  const P_ATM = 0.101325;

  function create(opt) {
    const o = opt || {};
    const st = { load: o.load != null ? o.load : 1, running: true, t: 0 };

    // Конденсатор. Есть связь с оборотной водой 134 (setCooling) — вакуум держит она: пар конденсируется при температуре
    // обратной воды плюс напор. Воды нет — конденсировать нечем, давление сразу атмосферное (на деле — за десятки секунд).
    function condenser(load) {
      const c = st.cooling;
      if (!c) {
        return { pCond: DESIGN.pCond * (1.3 - 0.3 * load), tCond: DESIGN.tCond - (1 - load) * 3, tCoolOut: DESIGN.tCoolOut - (1 - load) * 4 };
      }
      if (!(c.q > 0)) return { pCond: P_ATM, tCond: 100, tCoolOut: c.tHot };
      const tCond = Math.min(100, c.tHot + DESIGN.dtCond * load / (1 - (st.foul || 0)));   // грязные трубки: напор больше
      return { pCond: Math.min(P_ATM, psat(tCond)), tCond, tCoolOut: c.tHot };
    }

    function solve(load) {
      const ext = st.line && load > 0 ? st.line : null;
      const off = st.linked && !st.line, tIn = ext && ext.t != null ? ext.t : DESIGN.tIn;
      const steam = ext ? ext.steam : DESIGN.steam * load;
      const power = ext ? ext.power : steam * 1000 / 3600 * DESIGN.dh * 1000 * DESIGN.eta / 1000; // МВт
      return {
        load,
        steam,
        power,
        // пар из коллектора котла (twin/heatnet.js); пара нет — состояние остывающей линии модель не ведёт
        pIn: off ? null : ext && ext.p != null ? ext.p : DESIGN.pIn,
        tIn: off ? null : tIn,
        pExtr: off ? null : DESIGN.pExtr,      // держит регулируемый отбор; турбина стоит — резервная РОУ на тот же коллектор
        tExtr: off || !(load > 0) ? null : DESIGN.tExtr + DESIGN.dExtr * (tIn - DESIGN.tNom),
        ...condenser(load),
        level: DESIGN.hotwell,
      };
    }

    // Позиции 115 по смыслу таблицы DCS 3147-5N100-03. Раньше номер прибора разбирался «по цифре»,
    // и позиции с другим смыслом получали чужие числа: PT-11506 (конденсат после насосов) — давление
    // масла, LT-11501 (бак водоструйной системы) — уровень конденсатора, TE-11509 (вода в том же баке) —
    // температура конденсатора, PT-11502/04/05 — давление конденсатора в кПа. Чего модель не считает — null.
    const BY_TAG = {
      'PT-11501': (r) => r.pIn,         // пар на входе турбины
      'PT-11503': (r) => r.pExtr,       // отбор пара
      'TE-11501': (r) => r.tIn,
      'TE-11503': (r) => r.tExtr,
      'FT-11501': (r) => r.steam,       // пар на турбину, т/ч
    };
    function byTag(tag) {
      // чужой тег (TE-PP11301, TIE4200…) — не наш прибор: раньше на него отвечали числом «по шаблону»
      if (tag === 'TIE2203') return st.cooling ? st.cooling.tCold : DESIGN.tCoolIn;   // оборотная вода на входе конденсатора
      if (tag === 'TIE2204') return solve(st.running ? st.load : 0).tCoolOut;         // и на выходе
      if (!/^[A-Z]+-115/.test(tag)) return null;
      const r = solve(st.running ? st.load : 0);
      if (BY_TAG[tag]) return BY_TAG[tag](r);
      const kind = (/^([A-Z]+)/.exec(tag) || [])[1] || '';
      // генератор в сети: обороты синхронные, 3000 об/мин (50 Гц, регламент, стр. 209), от нагрузки не
      // зависят. Выбега нет: пара не стало — модель сразу показывает 0
      if (kind === 'HG') return st.running && r.load > 0 ? 3000 : 0;
      // ток насосов, положение задвижек (HSVO/HSVC — команды, HZSO/HZSC — концевики) и нагреватель бака модель не ведёт:
      // «нет данных». Раньше у всех насосов стояло 60 А, а задвижки были «открыты» и «закрыты» сразу
      return null;
    }

    function get(key) {
      if (typeof key === 'string' && key.indexOf('tag:') === 0) return byTag(key.slice(4));
      const r = solve(st.running ? st.load : 0);
      const map = {
        'p:in': r.pIn, 'p:extr': r.pExtr, 'p:cond': r.pCond, 't:in': r.tIn,
        't:extr': r.tExtr, 't:cond': r.tCond, 'f:steam': r.steam,
        'n:power': r.power, 'l:cond': r.level,
      };
      if (typeof key === 'string' && key.indexOf('v:') === 0) return 60;
      return map[key] != null ? map[key] : null;
    }

    return {
      get,
      step() {
        // Турбина идёт за паром из 114: нагрузку задаёт twin/chain.js по нагрузке
        // линии по сере (раньше — синус). Без связи нагрузка стоит на заданной.
        st.t += 1;
      },
      setLoad(v) { st.load = Math.max(0, Math.min(1.2, v)); },
      /** Пар и мощность из модели линии: { steam — т/ч, power — МВт, p — МПа, t — °C } или null — пара нет (twin/chain.js) */
      setSteam(x) { st.linked = true; st.line = x && x.steam > 0 ? x : null; },
      /** Оборотная вода 134: { q, tHot } — из twin/basins.js через twin/chain.js */
      setCooling(c) { st.cooling = c || null; },
      /** Загрязнение трубок конденсатора: доля потерянной теплопередачи (twin/faults.js) */
      setFouling(k) { st.foul = Math.max(0, Math.min(0.95, k || 0)); },
      load() { return st.load; },
      power() { return solve(st.load).power; },
      setRunning(k, v) { st.running = !!v; },
      isRunning() { return st.running; },
      solve: () => solve(st.load),
    };
  }

  const API = { create, DESIGN, psat };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinTurbine = API;
})();
