'use strict';
/*
 * Сквозная связь отделений на «Схемах»: конвейеры серы → плавление (111) →
 * склад жидкой серы (122) → печь (112–114) → склад кислоты (123) и турбина (115).
 *
 * Раньше модели складов и турбины жили сами по себе: приход серы и кислоты был
 * константой с синусом, турбина — синусом, а расходомеры отгрузки показывали
 * расход и при стоящих насосах. Замечание владельца (№ 9): «при изменении уставки
 * на конвейерах по всему тракту должны меняться показания агрегатов и датчиков».
 *
 * Что считается здесь (каждый шаг, до шага моделей отделений):
 *   1. q111 — сера с плавления, т/ч: фактический расход по лентам CV-12101A/B
 *      (scheme/sim.js, 'melt.sulfur'). На склад она идёт насосами PP-11104A/B
 *      (перечень 3147-5G111-06: насосы перекачки серы, Q = 30 м³/ч) — стоят оба,
 *      на склад ничего не приходит.
 *   2. Склад VE-12201 — материальный баланс twin/feed.js в модели линии:
 *      приход = q111 (если идут PP-11104), расход = подача на горелку.
 *   3. Подача на горелку. Допущение C1: печь ведут по производству плавления —
 *      задание расхода серы FIC-11202 равно q111, склад гасит разницу.
 *      В документах режима «нагрузка печи по конвейерам» прямо нет; без этого
 *      допущения склад 5 500 т (270 ч) отрезал бы печь от конвейеров. Насосы
 *      PP-12201A/B (регламент п. 4.2.2: подача серы на печь) стоят оба — подачи нет.
 *   4. Нагрузка линии = фактический расход серы / проектный (twin/combustion.js,
 *      'load'). Кислота на склад 123 — 66,5 т/ч (94 %, PFD поток 69) × нагрузка (стехиометрия:
 *      расход кислоты пропорционален сере), пар на турбину — 82 т/ч × нагрузка.
 *   4а. Сеть пара 0,8 МПа: её держит пар котла EX-11201 (отбор турбины, без неё — РОУ, регламент, стр. 209), а при стоящей линии —
 *      пусковой котёл 135. Пара меньше, чем берёт отделение 111, — давление падает (допущение: за 10 минут, запас труб мал).
 *   5. Отгрузка кислоты идёт, только когда работает насос своей линии и открыта задвижка
 *      кран-трубы (P&ID 3147-5G123-03, twin/acidstore.js); состояние насосов склада — из приложения.
 *
 * Модуль ничего не знает про DOM и время: шаг задаёт движок.
 */
(function () {
  const ASSUMPTIONS = [
    { id: 'C1', text: 'Задание расхода серы на печь равно сере с плавления (по лентам); склад VE-12201 гасит разницу.' },
    { id: 'C2', text: 'Расход кислоты на склад 123 пропорционален нагрузке линии по сере.' },
    { id: 'C3', text: 'Оборотная вода на кислотных холодильниках на 2 °C теплее воды бассейна 133: 30 °C по PFD, 28 °C по ведомости.' },
  ];
  const STEAM = 85.1;                  // т/ч, пар котла в проектном режиме: PFD, поток 111
  const any = (run, tags) => tags.some((t) => !!run(t));

  /**
   * Один шаг связи.
   * @param {object} p { base, line, storage, acid, turbine, basins, starter, furnace, dt } — модели (любая может отсутствовать),
   *   furnace — ручное задание серы на печь, т/ч; starter — пусковой котёл 135; dt — шаг модельного времени, с
   * @param {function} run tag → работает ли агрегат (с учётом резервных B)
   * @returns {object} что передано между отделениями — для проверки и подсказок
   */
  function couple(p, run) {
    const out = { melt: 0, toStore: 0, furnace: 0, load: 0, acidIn: 0, ship: false };
    if (!p || !p.base) return out;
    let steamLoad = null;
    out.melt = Math.max(0, p.base.get('melt.sulfur') || 0);
    out.toStore = any(run, ['PP-11104A', 'PP-11104B']) ? out.melt : 0;
    const fire = any(run, ['PP-12201A', 'PP-12201B']);
    // ручной ввод на FT-11202 — задание оператора вместо C1 (twin/manual.js)
    out.furnace = fire ? (p.furnace != null ? p.furnace : out.melt) : 0;
    if (p.line) {
      if (p.line.line && p.line.line.feed) p.line.line.feed.state.melt_t_h = out.toStore;
      p.line.setSulfur(out.furnace);
      out.load = Math.max(0, p.line.get('load') || 0);
    }
    if (p.storage && p.line && p.line.line && p.line.line.feed) {
      const f = p.line.line.feed;
      p.storage.couple({ level: f.level(), inflow: f.state.inflow_t_h, outflow: f.state.flow_t_h, tSteam: p.base.get('tsteam:05') });
    }
    out.ship = any(run, ['PP-12301A', 'PP-12301B']);
    if (p.acid) {
      out.acidIn = p.acid.DESIGN.inflow * out.load;
      const pumps = {};
      for (const t of ['PP-12301A', 'PP-12301B', 'PP-12302A', 'PP-12302B', 'PP-12303']) pumps[t] = !!run(t);
      p.acid.couple({ inflow: out.acidIn, pumps });
    }
    if (p.turbine) {
      const h = p.turbine.setSteam && p.line && p.line.line && p.line.line.heat ? p.line.line.heat() : null;
      if (h && !h.stopped) p.turbine.setSteam({ steam: p.line.get('tag:FT-11404'), power: h.turbinePowerMw,
        p: p.line.get('tag:PT-11407'), t: p.line.get('pfd:111:T') });
      else if (p.turbine.setSteam) p.turbine.setSteam(null);
      // нагрузка турбины и конденсатора — по пару, а не по сере: газ уносит часть тепла мимо котла
      p.turbine.setLoad(steamLoad = h && !h.stopped ? h.steam_t_h / STEAM : p.turbine.setSteam ? 0 : out.load);
    }
       if (p.base.setSteamNet && p.line && p.dt) {
      const boiler = p.line.get('tag:FT-11404') || 0, start = p.starter ? p.starter.get('tag:FIT-13503') || 0 : 0;
      const need = p.base.get('steam:in') || 0, want = 0.8 * (need > 0.01 ? Math.min(1, (boiler + start) / need) : 1), was = p.base.steamNet();
      p.base.setSteamNet(out.pNet = was + (want - was) * (1 - Math.exp(-p.dt / 600)));
    }
    // вода 131, 133, 134: расход бассейнов идёт за нагрузкой (twin/basins.js)
    for (const b of p.basins || []) if (b) b.setLoad(steamLoad != null && b.get('tag:FT-13402') != null ? steamLoad : out.load);
    const pool = (c) => (p.basins || []).find((b) => b && b.get('tag:FT-' + c) != null);
    const w131 = pool(13103), w133 = pool(13302), w134 = pool(13402);
    // производственная вода 131: подпитка бассейнов по испарению и технологическая вода линии
    if (w131 && w133 && w134 && p.line) w131.setUse(w133.use() + w134.use() + (p.line.get('tag:FT-11308') || 0));
    // кислотные холодильники: на PFD (потоки 81–87) вода 30 °C, в бассейне 133 — 28 °C (решение 7): разницу сохраняем
    if (w133 && p.line && p.line.line && p.line.line.ctl) {
      const l = w133.loop();
      p.line.line.ctl.cwTemp = 30 + l.tCold - w133.T_COLD;
      p.line.line.ctl.cwFlow = l.part;
    }
    // конденсатор турбины охлаждает вода 134: стоит турбина — нет тепла, стоят насосы — нет вакуума
    const cw = (p.basins || []).find((b) => b && b.loop && b.get('tag:FT-13402') != null);
    if (cw && p.turbine && p.turbine.setCooling) {
      cw.setHeat(p.turbine.isRunning());
      p.turbine.setCooling(cw.loop());
    }
    return out;
  }

  const API = { couple, ASSUMPTIONS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinChain = API;
})();
