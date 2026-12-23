'use strict';
/*
 * Электрика механизмов: мощность, ток, обратный сигнал.
 *
 * Мощность двигателей — чертежи поставщиков (docs_pdf/G111-agitators-Nanjing-Lanao,
 * G111-pumps-GA, G111-fan-BO-11101-9-28-10D) и кабельный журнал 3147-5D100.2-11; они
 * совпадают между собой. В перечне оборудования регламента мощности у части механизмов
 * другие (AG-11101 — 55 кВт, PP-11101 — 30 кВт): это данные до закупки.
 * Подача Q, напор H и среда насосов — регламент, перечень оборудования, стр. 180–190.
 *   AG-11101A/B  30 кВт, 61 об/мин          PP-11105A/B  11 кВт, 30 м³/ч, 40 м
 *   AG-11102/03  22 кВт, 53 об/мин          PP-11106A/B  22 кВт, 140 м³/ч, 30 м
 *   PP-11101A/B  22 кВт, 20 м³/ч, 40 м      PP-11107     7,5 кВт, 40 м³/ч, 25 м
 *   PP-11102A/B  22 кВт, 30 м³/ч, 35 м      PP-11108A/B  22 кВт, 60 м³/ч, 30 м
 *   PP-11103A/B  30 кВт, 80 м³/ч, 30 м      PP-11109A/B  15 кВт, 25 м³/ч, 30 м
 *   PP-11104A/B  15 кВт, 30 м³/ч, 25 м      BO-11101     55 кВт;  CV-12101A/B  11 кВт
 * Номинальный ток: I = P / (√3 · 380 В · cos φ · η) с типовыми cos φ и η двигателя
 * этой мощности; в документах тока нет, после поставки сверить с шильдиками.
 *
 * Физика: чем гуще среда, тем больше момент и мощность, но тем хуже
 * фактическая подача и тем слабее обратный сигнал (на щите он «плывёт» вниз
 * от номинала). Авария (XLA) — перегрузка по току или перегрев.
 *
 *   const m = TwinMotors.create();
 *   m.state('AG-11101A', { running: true, visc: 2.4 })
 *   // → { power: 48, current: 91, feedback: 0.61, alarm: true }
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  /* Паспорт: мощность (кВт), подача (м³/ч), напор (м), плотность среды (кг/м³), ток (А) */
  const RATED = {
    'AG-11101A': { kw: 30, kind: 'agitator', rpm: 61, amps: 57 },
    'AG-11101B': { kw: 30, kind: 'agitator', rpm: 61, amps: 57 },
    'AG-11102': { kw: 22, kind: 'agitator', rpm: 53, amps: 42 },
    'AG-11103': { kw: 22, kind: 'agitator', rpm: 53, amps: 42 },
    'PP-11101A': { kw: 22, kind: 'pump', q: 20, h: 40, rho: 1792, amps: 42 },
    'PP-11101B': { kw: 22, kind: 'pump', q: 20, h: 40, rho: 1792, amps: 42 },
    'PP-11102A': { kw: 22, kind: 'pump', q: 30, h: 35, rho: 1792, amps: 42 },
    'PP-11102B': { kw: 22, kind: 'pump', q: 30, h: 35, rho: 1792, amps: 42 },
    'PP-11103A': { kw: 30, kind: 'pump', q: 80, h: 30, rho: 1792, amps: 57 },
    'PP-11103B': { kw: 30, kind: 'pump', q: 80, h: 30, rho: 1792, amps: 57 },
    'PP-11104A': { kw: 15, kind: 'pump', q: 30, h: 25, rho: 1792, amps: 29 },
    'PP-11104B': { kw: 15, kind: 'pump', q: 30, h: 25, rho: 1792, amps: 29 },
    'PP-11105A': { kw: 11, kind: 'pump', q: 30, h: 40, rho: 962, amps: 22 },
    'PP-11105B': { kw: 11, kind: 'pump', q: 30, h: 40, rho: 962, amps: 22 },
    'PP-11106A': { kw: 22, kind: 'pump', q: 140, h: 30, rho: 1000, amps: 42 },
    'PP-11106B': { kw: 22, kind: 'pump', q: 140, h: 30, rho: 1000, amps: 42 },
    'PP-11107': { kw: 7.5, kind: 'pump', q: 40, h: 25, rho: 1000, amps: 15 },
    'PP-11108A': { kw: 22, kind: 'pump', q: 60, h: 30, rho: 1000, amps: 42 },
    'PP-11108B': { kw: 22, kind: 'pump', q: 60, h: 30, rho: 1000, amps: 42 },
    'PP-11109A': { kw: 15, kind: 'pump', q: 25, h: 30, rho: 1000, amps: 29 },
    'PP-11109B': { kw: 15, kind: 'pump', q: 25, h: 30, rho: 1000, amps: 29 },
    'BO-11101': { kw: 55, kind: 'fan', amps: 101 },
    'MR-12101A': { kw: 0.75, kind: 'vibrator', amps: 2 },
    'MR-12101B': { kw: 0.75, kind: 'vibrator', amps: 2 },
    'MR-12101C': { kw: 0.75, kind: 'vibrator', amps: 2 },
    'MR-12101D': { kw: 0.75, kind: 'vibrator', amps: 2 },
    'CV-12101A': { kw: 11, kind: 'conveyor', amps: 22 },
    'CV-12101B': { kw: 11, kind: 'conveyor', amps: 22 },
  };

  /* Электрические теги из таблиц подключений DCS (INST.408-001/002).
     Найдены не для всех механизмов: у воздуходувки, вибраторов бункеров и
     систем предварительного нагрева/сжигания. Обозначения:
       YSR_ — дистанционный пуск (DO), YSS_ — дистанционный останов (DO),
       II_  — сигнал тока (AI), SC_ — задание частоты преобразователя (AO). */
  const ELEC = {
    'MR-12101A': { start: 'YSR_MR_12101A', stop: 'YSS_MR_12101A', current: 'II_MR_12101A' },
    'MR-12101C': { start: 'YSR_MR_12101C', stop: 'YSS_MR_12101C', current: 'II_MR_12101C' },
    'BO-11301': { start: 'YSR_BO_11301', stop: 'YSS_BO_11301S', freq: 'SC_BO_11301' },
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /** Состояние механизма: мощность, ток, обратный сигнал, авария.
   *  input: { running, visc } — вязкость среды (1 = норма) */
  function state(tag, input) {
    const r = RATED[tag];
    if (!r) return null;
    const i = input || {};
    const run = i.running !== false;
    const visc = i.visc != null ? Math.max(1, i.visc) : 1;

    // мощность растёт с вязкостью: на 100 % гуще — примерно вдвое
    // вязкость грузит только мешалку и насос: лента, вентилятор и вибратор
    // от неё не зависят, иначе они ложно уходят в перегрузку
    const viscous = r.kind === 'agitator' || r.kind === 'pump';
    const loadFactor = viscous ? 1 + 0.9 * (visc - 1) : 1;
    let power = r.kw * (run ? clamp(0.72 * loadFactor, 0, 1.6) : 0);
    let current = r.amps * (run ? clamp(0.75 * loadFactor, 0, 1.6) : 0);

    // насос: мощность и ток из гидравлики P = Q·Δp/η, а не «по вязкости».
    // Асинхронный двигатель: I = I_ном·(0,3 + 0,7·K_загр), где 0,3 — ток
    // холостого хода (намагничивание), он есть даже без нагрузки.
    if (run && i.shaftKw != null && i.shaftKw > 0) {
      const pMotor = i.shaftKw / 0.9;                       // кВт, электрическая
      power = clamp(pMotor, 0, r.kw * 1.6);
      const k = clamp(pMotor / Math.max(0.1, r.kw), 0, 1.6);
      current = r.amps * (0.3 + 0.7 * k);
    }

    // обратный сигнал (положение/частота/расход) падает, когда среда густая
    const feedback = run ? clamp(1 / (1 + 0.45 * (visc - 1)), 0.2, 1) : 0;

    // авария: перегрузка по току выше 115 % номинала
    const alarm = run && current > r.amps * 1.15;

    return {
      tag,
      kind: r.kind,
      rated: r.kw,
      power: Math.round(power * 10) / 10,
      current: Math.round(current),
      feedback: Math.round(feedback * 100) / 100,
      alarm,
      running: run,
      rpm: r.rpm || null,
      q: r.q || null,
      elec: ELEC[tag] || null,
    };
  }

  const API = { RATED, ELEC, state };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinMotors = API;
})();
