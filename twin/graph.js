'use strict';
// IIFE: файл подключается и как обычный <script>, и как модуль Node.
(function () {
/*
 * Граф процесса: аппараты — узлы, потоки — рёбра.
 *
 * Источник топологии и проектных значений — PFD (pfd/pfd-data.js): у каждого
 * потока там записано, из какого аппарата он идёт и в какой приходит. Мы не
 * рисуем граф «от руки», а читаем его оттуда, поэтому схема и расчёт не
 * разойдутся с чертежом.
 *
 * В PFD часть кислотных потоков идёт «из тройника» — аппарата для них нет.
 * Такие места закрыты поправкой PATCH. Поправка не доверяется на слово:
 * selftest проверяет, что после неё материальный баланс узла сходится
 * на проектных числах. Что не сходится — остаётся в unresolved.
 *
 * Модуль ничего не знает про DOM.
 */

const M_GAS = { SO2: 64.058, SO3: 80.056, O2: 31.998, N2: 28.013, H2O: 18.015 };
const NM3_KMOL = 22.414;            // нм3/кмоль
// порядок полей в pfd-data: g = [SO2, SO3, O2, N2, сухой, H2O, влажный, P, T]
const G_ORDER = ['SO2', 'SO3', 'O2', 'N2', 'dry', 'H2O', 'wet', 'p', 'T'];

/*
 * Поправка к топологии PFD.
 *  ends      — концы потоков, которых нет на чертеже (тройники и сборки)
 *  junctions — сами тройники
 *  drivenBy  — какой насос гонит поток (по схеме блокировок: PP-11301 сушка,
 *              PP-11302 1-я абсорбция, PP-11303 2-я абсорбция)
 */
const PATCH = {
  junctions: [
    { tag: 'J-54', name: 'Раздача кислоты на охладители 1-й абсорбции' },
    { tag: 'J-60', name: 'Сбор кислоты перед 1-й абсорбцией' },
    { tag: 'J-62', name: 'Возврат кислоты в ёмкость VE-11301' },
    { tag: 'J-63', name: 'Раздача кислоты после 2-й абсорбции' },
    { tag: 'J-5', name: 'Развилка газа печи: в котёл и в обвод котла' },
    { tag: 'J-9', name: 'Смешение охлаждённого газа с горячим обводом (температура на входе 1-й ступени)' },
    { tag: 'J-116', name: 'Сбор пара низкого давления на деаэратор' },
    { tag: 'J-71', name: 'Разбавление водой циркуляции продукта до товарной концентрации' },
  ],
  ends: {
    5: { to: 'J-5' }, 6: { from: 'J-5' }, 7: { from: 'J-5', to: 'J-9' },
    8: { to: 'J-9' }, 9: { from: 'J-9' },
    113: { to: 'J-116' }, 115: { to: 'J-116' }, 116: { from: 'J-116' },
    70: { to: 'J-71' }, 78: { to: 'J-71' }, 71: { from: 'J-71' },
    53: { to: 'J-62' }, 61: { to: 'J-62' }, 62: { from: 'J-62' },
    54: { to: 'J-54' }, 56: { from: 'J-54' }, 58: { from: 'J-54' },
    57: { to: 'J-60' }, 59: { to: 'J-60' }, 60: { from: 'J-60' },
    63: { to: 'J-63' }, 64: { from: 'J-63' }, 65: { from: 'J-63' },
  },
  drivenBy: { 51: 'PP-11301', 54: 'PP-11302', 63: 'PP-11303', 68: 'PP-11304' },
};

/** Масса газового потока, т/ч, по составу в нм3/ч */
function gasMass(g) {
  let kg = 0;
  for (const k of Object.keys(M_GAS)) kg += ((g[k] || 0) / NM3_KMOL) * M_GAS[k];
  return kg / 1000;
}

/** Достаём поток из pfd-data в одинаковом виде: расход по массе и состав */
function readStream(id, s) {
  const out = {
    id: String(id), kind: s.k, name: s.n || '', sheets: s.sh || [],
    from: null, to: null, source: 'design', calc: null,
  };
  if (s.g) {
    const d = {};
    G_ORDER.forEach((k, i) => { d[k] = s.g[i]; });
    out.phase = 'gas';
    out.design = { gas: d, T: d.T, p_kpa: d.p, mass_t_h: gasMass(d) };
  } else {
    out.phase = 'liquid';
    const wt = s.wt != null ? parseFloat(String(s.wt).replace(',', '.')) : null;
    // давление жидкостей и пара в PFD — МПа (лист 3: вода и пар котла); у газа — кПа изб.
    out.design = { mass_t_h: s.th, rho: s.rho, vol_m3_h: s.m3, T: s.t, wt_pct: wt, p_mpa: s.p != null ? s.p : null };
  }
  return out;
}

function build(pfd, patch) {
  const P = patch || PATCH;
  const streams = new Map();
  const nodes = new Map();

  const node = (tag, kind) => {
    if (!nodes.has(tag)) nodes.set(tag, { tag, kind: kind || 'equipment', in: [], out: [] });
    return nodes.get(tag);
  };

  for (const [id, s] of Object.entries(pfd.streams)) streams.set(String(id), readStream(id, s));

  // направление: sheet.flow[id] = [[откуда], [куда], [прочее]]
  for (const sh of pfd.sheets) {
    for (const [id, f] of Object.entries(sh.flow || {})) {
      const st = streams.get(String(id));
      if (!st) continue;
      if (f[0] && f[0].length && !st.from) st.from = f[0][0];
      if (f[1] && f[1].length && !st.to) st.to = f[1][0];
    }
  }
  // аппараты, у которых есть карточка или запись на листе
  for (const sh of pfd.sheets) for (const e of sh.eq) node(e.tag);

  // поправка к топологии
  for (const j of P.junctions) node(j.tag, 'junction').name = j.name;
  const patched = [];
  for (const [id, e] of Object.entries(P.ends)) {
    const st = streams.get(String(id));
    if (!st) continue;
    if (e.from && !st.from) { st.from = e.from; st.patched = true; }
    if (e.to && !st.to) { st.to = e.to; st.patched = true; }
    patched.push(String(id));
  }
  for (const [id, pump] of Object.entries(P.drivenBy || {})) {
    const st = streams.get(String(id));
    if (st) st.drivenBy = pump;
  }

  // границы системы: поток без одного конца приходит снаружи или уходит наружу
  for (const st of streams.values()) {
    if (st.from) node(st.from).out.push(st.id); else st.external = 'in';
    if (st.to) node(st.to).in.push(st.id); else st.external = st.external === 'in' ? 'isolated' : 'out';
  }

  return { nodes, streams, patched };
}

/**
 * Материальный баланс узла по проектным числам, т/ч.
 * Входящие потоки минус исходящие: у реакторов и башен разность равна
 * тому, что превратилось или перешло в другую фазу, и её надо объяснять.
 */
function nodeBalance(graph, tag, pick) {
  const n = graph.nodes.get(tag);
  const get = pick || ((st) => st.design.mass_t_h);
  let inn = 0, out = 0;
  const miss = [];
  for (const id of n.in) { const v = get(graph.streams.get(id)); if (v == null) miss.push(id); else inn += v; }
  for (const id of n.out) { const v = get(graph.streams.get(id)); if (v == null) miss.push(id); else out += v; }
  return { tag, in: inn, out, diff: out - inn, ins: n.in, outs: n.out, missing: miss };
}

const API = { build, nodeBalance, gasMass, PATCH, M_GAS, NM3_KMOL, G_ORDER };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TwinGraph = API;
})();
