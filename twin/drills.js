'use strict';
/*
 * Учебные аварии: что сработает, в каком порядке и что делать оператору.
 *
 * Прогон идёт на отдельной копии сводной модели «Схем» (makeAllSim) с вычислителем блокировок
 * scheme/shield-ilk.js — живое состояние не меняется. Порядок событий не записан заранее: его даёт
 * расчёт. Записаны только вводная и действия персонала, у каждого действия — источник:
 *   РГ   — регламент, табл. 12.5.1 (стр. 154–159), и названные пункты;
 *   ЛС   — логические схемы 3147-5N1xx-08 (что нужно для сброса блокировки).
 * Действий, которых в документах нет, здесь не придумываем.
 *
 * Отказы, которые растут постепенно (twin/faults.js), идут тем же прогоном: { fault, value, ramp — за сколько минут }. У них в ленте
 * ещё два вида событий: sign — показание заметно ушло (на 5 %), limit — вышло за уставку таблицы DCS.
 *
 * Модуль не знает про DOM и время: модель и вычислитель передаёт вызывающий.
 */
(function () {
  const DRILLS = [
    { id: 'feedwater', title: 'Остановились питательные насосы котла', minutes: 10,
      intro: 'Рабочий насос PP-114.101A отключился, резервный B не пущен.',
      do: [{ stop: 'PP-114.101A' }],
      watch: [['Уровень в барабане', 'tag:LT-11401A~C', 'мм', 0], ['Сера в печь', 'sulfur', 'т/ч', 1], ['Обороты турбины', 'tag:HG-11501', 'об/мин', 0]],
      steps: [
        ['Убедиться, что воздуходувка и насосы серы остановились', 'ЛС F-1, B-PROC'],
        ['Проверить уровень в барабане котла', 'РГ, табл. 12.5.1'],
        ['Пустить резервный питательный насос PP-114.101B', 'ЛС F-1: причина уходит, когда идёт хотя бы один насос'],
        ['После восстановления уровня сбросить блокировки F-1 и B-PROC', 'ЛС F-1, B-PROC'],
      ] },
    { id: 'cw133', title: 'Нет оборотной воды на кислотные холодильники', minutes: 10,
      intro: 'Остановились оба рабочих насоса оборотной воды 133.',
      do: [{ stop: 'PP-13301A' }, { stop: 'PP-13301B' }],
      watch: [['Давление оборотной воды 133', 'tag:PT-13302', 'МПа', 2], ['Расход оборотной воды 133', 'tag:FT-13302', 'м³/ч', 0], ['Сера в печь', 'sulfur', 'т/ч', 1]],
      steps: [
        ['Остановить установку серной кислоты', 'РГ, табл. 12.5.1, «Отсутствие охлаждающей воды на кислотные холодильники»'],
        ['Проверить, что ниже 0,25 МПа воздуходувка остановилась сама', 'РГ, п. 4.2.10'],
        ['Пустить резервный насос PP-13301C', 'ведомость 3147-5S133/134-09: два рабочих, один резервный'],
      ] },
    { id: 'cw134', title: 'Нет оборотной воды на конденсатор турбины', minutes: 10,
      intro: 'Остановились оба рабочих насоса оборотной воды 134.',
      do: [{ stop: 'PP-13401A' }, { stop: 'PP-13401B' }],
      watch: [['Давление в конденсаторе, абс.', 'p:cond', 'МПа', 3], ['Обороты турбины', 'tag:HG-11501', 'об/мин', 0], ['Сера в печь', 'sulfur', 'т/ч', 1]],
      steps: [
        ['Убедиться, что турбина остановлена по вакууму', 'ЛС T-11'],
        ['Пустить резервный насос PP-13401C', 'ведомость 3147-5S133/134-09: два рабочих, один резервный'],
        ['После восстановления вакуума сбросить блокировку T-11', 'ЛС T-11'],
      ] },
    { id: 'air', title: 'Нет воздуха КИП', minutes: 20,
      intro: 'Рабочий компрессор CO-13601A остановился, резервный B не пущен.',
      do: [{ stop: 'CO-13601A' }],
      watch: [['Воздух КИП', 'tag:PT-13602', 'МПа', 2, 'воздух КИП кончился'], ['Технологический воздух', 'tag:PT-13601', 'МПа', 2]],
      note: 'Регламент обещает час работы КИПиА от буферных ёмкостей. По объёму ресиверов (6 и 10 м³), магистралей (2,5 м³) и расходу 15 Нм³/мин воздуха '
        + 'хватает на минуты. Блокировки по давлению воздуха в проекте нет.',
      steps: [
        ['Пустить резервный компрессор CO-13601B', 'РГ, п. 4.2.14: один рабочий, один резервный'],
        ['Если воздуха нет — остановить установку: регулирующие клапаны встают в безопасное положение', 'РГ, табл. 12.5.1'],
        ['Остановить плавление серы, обогрев паром оставить, уровень конденсата вести вручную', 'РГ, табл. 12.5.1'],
      ] },
    { id: 'demin', title: 'Нет обессоленной воды в деаэратор', minutes: 60,
      intro: 'Насос PP-11305A отключился, резервный B не пущен.',
      do: [{ stop: 'PP-11305A' }],
      watch: [['Уровень деаэратора', 'tag:LT-114.151A,B', 'мм', 0, 'деаэратор пуст'], ['Уровень в барабане', 'tag:LT-11401A~C', 'мм', 0]],
      note: 'Блокировки по низкому уровню деаэратора среди 42 блокировок проекта нет: за уровнем следит оператор.',
      steps: [
        ['Пустить резервный насос PP-11305B', 'перечень оборудования: два насоса'],
        ['Если воды нет — остановить установку серной кислоты', 'РГ, табл. 12.5.1, «Отсутствие деминерализованной воды в деаэраторе»'],
      ] },
    { id: 'blower', title: 'Остановилась воздуходувка', minutes: 10,
      intro: 'Воздуходувка BO-11301 отключилась.',
      do: [{ stop: 'BO-11301' }],
      watch: [['Сера в печь', 'sulfur', 'т/ч', 1], ['Обороты турбины', 'tag:HG-11501', 'об/мин', 0]],
      steps: [
        ['Убедиться, что подача серы в печь прекратилась', 'ЛС F-1'],
        ['Если работа не возобновится за час — снять серные форсунки', 'РГ, табл. 12.5.1, «Отсутствие электроэнергии»'],
        ['Открыть вручную обводные клапаны котла и конвертера, закрыть пар на охлаждающие змеевики конвертера', 'РГ, табл. 12.5.1'],
        ['Закрыть непрерывную продувку, проверить уровень в барабане и работу питательного насоса', 'РГ, табл. 12.5.1'],
        ['Не позднее 5 минут закрыть охлаждающую воду к холодильникам и маслоохладителю воздуходувки', 'РГ, табл. 12.5.1'],
      ] },
    { id: 'bearing', title: 'Греется подшипник турбины', minutes: 10,
      intro: 'Температура переднего вкладыша растёт: 90 °C, через 5 минут 101 °C.',
      do: [{ force: 'tag:TIE4201', value: 90 }, { force: 'tag:TIE4201', value: 101, at: 5 }],
      watch: [['Обороты турбины', 'tag:HG-11501', 'об/мин', 0], ['Сера в печь', 'sulfur', 'т/ч', 1]],
      steps: [
        ['По сигналу 85 °C проверить смазку и охлаждение масла: при 100 °C турбина остановится', 'ЛС T-04, таблица DCS'],
        ['После останова проверить пуск масляных насосов и валоповорота', 'ЛС T-01, T-17'],
      ] },
    { id: 'generator', title: 'Сработала защита генератора', minutes: 10,
      intro: 'Электрическая защита генератора дала сигнал.',
      do: [{ force: 'tag:Электрический сигнал', value: 1 }],
      watch: [['Обороты турбины', 'tag:HG-11501', 'об/мин', 0], ['Сера в печь', 'sulfur', 'т/ч', 1]],
      steps: [
        ['Убедиться, что турбина остановлена', 'ЛС T-16'],
        ['Причину выясняют электрики; сброс — после её устранения', 'ЛС T-16'],
      ] },
  ];
  // механизмы, останов которых показываем в ленте событий
  const UNITS = ['BO-11301', 'PP-12201A', 'PP-114.101A', 'PP-11301', 'PP-11302', 'PP-11303', 'ST-11501',
    'PP-13301A', 'PP-13301B', 'PP-13401A', 'PP-13401B', 'PP-11305A', 'CO-13601A'];
  const WARMUP_S = 120, STEP_S = 5, SIGN = 0.05;

  /**
   * Прогон по шагам: генератор отдаёт долю пройденного, чтобы долгий расчёт не останавливал страницу.
   * @param {object} drill одна из DRILLS или отказ (twin/faults.js)
   * @param {object} sim   копия сводной модели (makeAllSim), ilk — TmkShieldIlk.create(...)
   * @param {function} [onStep] (s, sim, events, r) — после каждого шага прогона; по нему «Ход процесса» записывает кадры
   * @returns {{events:Array, before:Array, after:Array, held:string[]}} события со временем от аварии, с
   */
  function* steps(drill, sim, ilk, onStep) {
    const STEP = drill.step || STEP_S;                       // долгие отказы идут шагом 30–60 с, внутри модель делит его сама
    if (sim.setSpeed) sim.setSpeed(STEP / STEP_S);           // шаг модели = шаг прогона, с
    const get = (k) => sim.get(k), on = (t) => !!sim.isRunning(t);
    const units = UNITS.filter((t) => sim.isRunning(t) != null);
    const tick = () => {
      sim.step(STEP_S);                                      // × скорость = STEP
      const r = ilk.step(get, on);
      for (const t of r.stop) if (on(t)) sim.setRunning(t, false);
      return r;
    };
    const read = () => drill.watch.map(([title, key, unit, digits]) => {
      const v = get(key);
      return { title, unit, digits, v: typeof v === 'number' && isFinite(v) ? v : null };
    });
    let r = null;
    for (let s = 0; s < WARMUP_S; s += STEP) r = tick();
    const fired = new Set(r.list.filter((x) => x.fired).map((x) => x.id));
    // уже действующая без ступеней (CSV-11101: чистый конденсат идёт обычным путём) — не событие аварии
    for (const x of r.list) {
      const it = ilk.items.find((q) => q.id === x.id);
      if (x.fired && it && x.causes.some((c, i) => c.ok && it.causes[i] && it.causes[i].stage !== 'alarm') && it.kind !== 'alarm') fired.add(x.id + '!');
    }
    const run0 = new Set(units.filter(on));
    const before = read(), events = [];
    const todo = drill.do.map((a) => Object.assign({ at: 0 }, a));
    const signs = drill.fault ? drill.watch.map((w, i) => ({ w, v0: before[i].v, lim: sim.limitsOf ? sim.limitsOf(w[1]) : null })) : [];
    for (let s = 0; s <= drill.minutes * 60; s += STEP) {
      for (const a of todo) {
        if (a.done || s < a.at * 60) continue;
        if (a.fault) {                                       // растёт ramp минут
          const k = a.ramp ? Math.min(1, (s / 60 - a.at) / a.ramp) : 1;
          sim.setFault(a.fault, a.value * k);
          if (!a.seen) { a.seen = true; events.push({ s, kind: 'fault', tag: a.fault, text: drill.title }); }
          a.done = k >= 1;
          continue;
        }
        a.done = true;
        if (a.stop) { sim.setRunning(a.stop, false); run0.delete(a.stop); events.push({ s, kind: 'fault', tag: a.stop, text: a.stop + ' остановлен' }); }
        else { sim.force(a.force, a.value); events.push({ s, kind: 'fault', tag: a.force, text: a.force.replace(/^tag:/, '') + (a.value === 1 ? ': сработал' : ': ' + a.value + ' °C') }); }
      }
      r = tick();
      for (const x of r.list) {
        const it = ilk.items.find((q) => q.id === x.id);
        const alarm = (i) => !!(it && it.causes[i] && it.causes[i].stage === 'alarm');
        // «сигнал» и «останов» одной блокировки — разные события; показываем причину своей ступени
        const hit = x.causes.map((c, i) => ({ c, warn: alarm(i) || (it && it.kind === 'alarm') })).filter((q) => q.c.ok);
        const cause = hit.find((q) => !q.warn) || hit[0], trip = !!cause && !cause.warn;
        const key = x.id + (trip ? '!' : '');
        // подпитка бассейнов (LSV-13101/13301/13401) открывается раз в несколько часов и у исправного завода
        if (drill.fault && /^I-13[134]01$/.test(x.id)) continue;
        if (!x.fired || fired.has(key) || fired.has(x.id + '!') || (!trip && fired.has(x.id))) continue;
        fired.add(key);
        const c = cause && cause.c;
        events.push({ s, kind: 'ilk', tag: x.id, trip, text: it ? it.title : x.id, why: c ? c.tag + ': ' + c.why : '' });
      }
      for (const g of signs) {
        const v = get(g.w[1]);
        if (typeof v !== 'number' || typeof g.v0 !== 'number') continue;
        if (!g.sign && Math.abs(v - g.v0) > SIGN * Math.max(Math.abs(g.v0), 1e-9)) { g.sign = true; events.push({ s, kind: 'sign', tag: g.w[1], text: g.w[0], up: v > g.v0 }); }
        for (const L of ['HH', 'H', 'L', 'LL']) {
          const x = g.lim && g.lim[L], up = L[0] === 'H';
          if (typeof x !== 'number' || fired.has(g.w[1] + L) || (up ? v < x || g.v0 >= x : v > x || g.v0 <= x)) continue;
          fired.add(g.w[1] + L); events.push({ s, kind: 'limit', tag: g.w[1], text: g.w[0], up, value: x, unit: g.w[2] });
        }
      }
      // величина, которая дошла до нуля (пятое поле в watch)
      for (const w of drill.watch) if (w[4] && !fired.has(w[1]) && get(w[1]) <= 0) { fired.add(w[1]); events.push({ s, kind: 'zero', tag: w[1], text: w[4] }); }
      for (const t of run0) if (!on(t)) { run0.delete(t); events.push({ s, kind: 'stop', tag: t, text: t + ' остановлен' }); }
      if (onStep) onStep(s, sim, events, r);
      yield s / (drill.minutes * 60);
    }
    return { events, before, after: read(), held: Array.from(new Set(r.stop)) };
  }
  /** Весь прогон сразу */
  function run(drill, sim, ilk, onStep) {
    const g = steps(drill, sim, ilk, onStep);
    let x = g.next();
    while (!x.done) x = g.next();
    return x.value;
  }

  const API = { DRILLS, UNITS, run, steps };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinDrills = API;
})();
