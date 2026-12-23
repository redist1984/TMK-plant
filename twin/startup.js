'use strict';
/*
 * Сценарии «Пуск из холодного состояния» и «Останов на ремонт» для «Схем». Последовательность — Временный регламент,
 * стр. 160–171; каждый шаг меняет настоящую модель (насосы, горелки, воздух, серу) и кончается, когда модель дошла до условия
 * регламента, а не по таймеру. Прогон идёт на копии модели всех отделений, как учебные аварии (twin/drills.js).
 *
 * Упрощения (решение 24, docs/resheniya-dvoinik.md): катализатор греет EX-11208 с горелкой SM-11203, а не дымовые газы печи через
 * обвод котла; нагрузка растёт на 10 % в час (в документах темпа нет, то же в docs/pusk-3d.md); продувок при дегазации две —
 * регламент ведёт их «до нуля SO₃», а сколько SO₃ держит катализатор, в документах нет. Автоматика пуска B-START не проверяется.
 * Модуль работает и в Node, и в браузере (self.TwinStartup).
 */
(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const S0 = 20.48, AIR0 = 135313;                          // т/ч серы и нм³/ч воздуха, PFD, потоки 50 и 4
  const SPEED = 60, FRAME_S = 1800;                         // шаг модели — минута; кадр — полчаса
  const BELTS = ['CV-12101A', 'CV-12101B'], ACID = ['PP-11301', 'PP-11302', 'PP-11303', 'PP-11304'];
  const each = (sim, tags, on) => tags.forEach((t) => sim.setRunning(t, on));
  const warm = (sim) => sim.linePlant().state.warm;
  const cold4 = (sim) => Math.min.apply(null, warm(sim).cat), hot4 = (sim) => Math.max.apply(null, warm(sim).cat);
  const air = (sim, m3h) => sim.setAir(m3h / AIR0);
  function feed(sim, t_h) {
    for (const t of BELTS) { sim.setSp(t, t_h / 2); sim.setRunning(t, t_h > 0); }
    sim.setRunning('PP-12201A', t_h > 0);
  }
  /** Нагрузка по 10 % в час: вверх — сначала воздух, вниз — сначала сера (стр. 171) */
  const ramp = (from, to) => ({
    tick(sim, s, st) {
      const k = Math.min(1, s / 3600 / (Math.abs(to - from) * 10)), v = from + (to - from) * k, lag = Math.sign(to - from) * 0.02;
      st.done = k >= 1;
      feed(sim, S0 * Math.max(Math.min(from, to), Math.min(Math.max(from, to), v - (lag > 0 && k < 1 ? lag : 0))));
      sim.setAir(v - (lag < 0 && k < 1 ? lag : 0));
    },
    until: (sim, s, st) => st.done,
  });

  const PLANS = [
    { id: 'start', title: 'Пуск из холодного состояния',
      init(sim) {
        feed(sim, 0); each(sim, ACID.concat(['ST-11501', 'BO-11301', 'PP-114.101A', 'PP-11305A']), false);
        sim.linePlant().setCold();
      },
      steps: [
        { title: 'Пусковой котёл 135 даёт пар 0,8 МПа', src: 'РГ, стр. 156: без пара на обогрев серы завод не работает; описание котла 135',
          do(sim) { sim.setRunning('PP-13501A', true); sim.setRunning('XX-13501', true); },
          until: (sim, s) => s > 1800 && sim.get('tag:PI-13502') > 0.7, max: 3 },
        { title: 'Сушка катализатора сухим горячим воздухом', src: 'РГ, стр. 168: 40 000–45 000 м³/ч через EX-11208, 6–8 часов',
          do(sim) { each(sim, ['PP-11301', 'BO-11301', 'SM-11203'], true); },
          until: (sim, s) => s >= 8 * 3600 },
        { title: 'Нагрев печи до 600 °C, катализатор греется следом', src: 'РГ, стр. 169: печь 20 °C в час, слои 5–10 °C в час, сушильная башня стоит',
          do(sim) { sim.linePlant().setConc(98.5); each(sim, ['PP-11301'], false); each(sim, ['SM-11202', 'PP-114.101A', 'PP-11305A'], true); },
          until: (sim) => warm(sim).brick >= 600, max: 48 },
        { title: 'Выдержка при 600 °C', src: 'РГ, стр. 169: около двух часов',
          until: (sim) => warm(sim).brick > 605, max: 4 },
        { title: 'Печь до 900 °C, все слои выше 430 °C', src: 'РГ, стр. 169: печь 900–1000 °C, слои выше 430 °C, первый не выше 500 °C',
          until: (sim) => warm(sim).brick >= 900 && cold4(sim) > 430, max: 48 },
        { title: 'Горелки погашены, продувка сухим воздухом', src: 'РГ, стр. 169: удалить влажные газы; печь не холоднее 650 °C',
          do(sim) { each(sim, ['SM-11202', 'SM-11203'], false); each(sim, ACID, true); air(sim, 48000); },
          until: (sim, s) => s >= 3600 || warm(sim).brick < 650 },
        { title: 'Сера в печь: одна форсунка, 6,5 т/ч', src: 'РГ, стр. 170–171: воздух 48 000 м³/ч, на входе 1-го слоя 440 °C, дальше слои зажигаются по очереди',
          do(sim) { sim.linePlant().setConc(98.5); feed(sim, 6.5); },
          until: (sim) => cold4(sim) > 390, max: 24 },
        Object.assign({ title: 'Нагрузка до 70 %', src: 'РГ, стр. 171: сначала воздух, потом сера; темп 10 % в час — допущение' }, ramp(0.37, 0.7)),
        { title: 'Пуск турбины', src: 'РГ, стр. 171: после того как конвертер и абсорбция установились',
          do(sim) { sim.setRunning('ST-11501', true); each(sim, ['XX-13501', 'PP-13501A'], false); }, until: (sim, s) => s >= 3600 },
        Object.assign({ title: 'Нагрузка до 100 %', src: 'РГ, стр. 171; темп 10 % в час — допущение' }, ramp(0.7, 1)),
        { title: 'Режим установился', src: 'проектный режим PFD, лист 1', until: (sim, s) => s >= 6 * 3600 },
      ] },
    { id: 'stop', title: 'Останов на ремонт и остывание',
      init() {},
      steps: [
        Object.assign({ title: 'Нагрузка снижается до 50 %', src: 'РГ, стр. 171: сначала сера, потом воздух; темп 10 % в час — допущение' }, ramp(1, 0.5)),
        { title: 'Турбина остановлена, пар 0,8 МПа держит котёл 135', src: 'РГ, стр. 156 и 161: сера в трубах не должна застыть',
          do(sim) { each(sim, ['PP-13501A', 'XX-13501'], true); sim.setRunning('ST-11501', false); },
          until: (sim, s) => s > 1800 && sim.get('tag:PI-13502') > 0.7, max: 3 },
        { title: 'Сера закрыта, остатки в форсунках сгорают', src: 'РГ, стр. 160: воздуходувка работает, пока сера не сгорит, и не дольше двух минут',
          do(sim) { feed(sim, 0); }, until: (sim, s) => s >= 120 },
        ...[1, 2].map((n) => [
          { title: 'Дегазация ' + n + ': продувка сухим воздухом до 500 °C', src: 'РГ, стр. 162–163: 35 000 м³/ч, пока на выходе печи (TE-11205) не станет 500 °C; все башни орошаются',
            do(sim) { each(sim, ['SM-11202'], false); each(sim, ACID, true); air(sim, 35000); }, until: (sim) => sim.get('tag:TE-11205A') <= 500, max: 48 },
          { title: 'Дегазация ' + n + ': нагрев печи до 900 °C', src: 'РГ, стр. 162: 50 °C в час, газы горелки — в атмосферу перед конвертером',
            do(sim) { sim.linePlant().ctl.heatRate = 50; each(sim, ['SM-11202'], true); }, until: (sim) => warm(sim).brick >= 900, max: 48,
            end(sim) { sim.linePlant().ctl.heatRate = null; each(sim, ['SM-11202'], false); } },
        ]).flat(),
        { title: 'Остывание воздухом', src: 'РГ, стр. 164: печь 30–40 °C в час, катализатор не быстрее 30 °C в час',
          do(sim) { each(sim, ACID, true); air(sim, 35000); },
          // воздух убавляют, когда печь остывает быстрее 35 °C в час
          tick(sim, s, st) {
            const t = warm(sim).brick, rate = st.t == null ? 0 : (st.t - t) * 3600 / SPEED;
            st.t = t; st.q = Math.max(13600, Math.min(35000, (st.q || 25000) * (rate > 35 ? 0.98 : 1.02))); air(sim, st.q);
          },
          until: (sim) => warm(sim).brick <= 100 && hot4(sim) <= 100, max: 120 },
        { title: 'Воздуходувка и насосы остановлены', src: 'РГ, стр. 164',
          do(sim) { each(sim, ACID.concat(['BO-11301', 'PP-114.101A', 'PP-11305A']), false); }, until: (sim, s) => s >= 3600 },
      ] },
  ];

  /**
   * Прогон по частям: create(план, копия модели, onFrame).next(мс) считает не дольше заданного и отвечает, закончен ли сценарий.
   * onFrame(s, sim, events) — кадр каждые полчаса модельного времени и на каждом новом шаге.
   */
  function create(plan, sim, onFrame) {
    const events = [];
    let i = -1, s = 0, from = 0, st = {}, last = -1e9;
    sim.setSpeed(SPEED);
    plan.init(sim);
    const enter = () => {
      i++; from = s; st = {};
      const p = plan.steps[i];
      if (!p) return;
      if (p.do) p.do(sim);
      events.push({ s, kind: 'step', tag: '', text: p.title, src: p.src });
      last = -1e9;
    };
    const frame = () => { last = s; if (onFrame) onFrame(s, sim, events); };
    enter();
    function tick() {
      const p = plan.steps[i];
      if (p.tick) p.tick(sim, s - from, st);
      sim.step(1); s += SPEED;
      // сушка воздуха разбавляет кислоту, а новой без серы нет: ниже 93 % башня уже не сушит (twin/plant.js, A5)
      const acid = sim.linePlant();
      if (acid.conc1() < 93 && sim.isRunning('PP-11301') && sim.get('sulfur') < 0.01) {
        acid.setConc(98.5);
        events.push({ s, kind: 'acid', tag: 'VE-11301', text: 'Кислоту в сборнике VE-11301 меняют на крепкую', src: 'сушка воздуха разбавила её до 93 %; довести до 98,5 % — РГ, стр. 170' });
      }
      if (s - last >= FRAME_S) frame();
      const late = p.max && s - from > p.max * 3600;
      if (late) events.push({ s, kind: 'late', tag: '', text: p.title, src: 'условие шага не выполнено за ' + p.max + ' ч' });
      if (late || p.until(sim, s - from, st)) { if (p.end) p.end(sim); enter(); if (!plan.steps[i]) frame(); }
    }
    return {
      events,
      time: () => s,
      share: () => i / plan.steps.length,
      done: () => !plan.steps[i],
      next(ms, now) { const t0 = now ? now() : 0; do { for (let k = 0; k < 10 && plan.steps[i]; k++) tick(); } while (plan.steps[i] && now && now() - t0 < ms); return !plan.steps[i]; },
    };
  }

  const API = { PLANS, create };
  if (isNode) module.exports = API;
  else self.TwinStartup = API;
})();
