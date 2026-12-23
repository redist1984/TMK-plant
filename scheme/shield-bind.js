'use strict';
// IIFE: файл подключается и как модуль Node (проверки), и как обычный <script>.
(function () {
/*
 * Привязка позиций щита DCS (экраны тренажёра) к расчёту модели.
 *
 * На щите позиция называется так, как её назвал тренажёр: PI_11202, TIC_11205A,
 * TE_11229A_1. В модели прибор — тег из таблицы мониторинга DCS 3147-5N100-03 и
 * перечня КИП: PT-11202, TE-11205A/B, TE-11229A/B. Смысл прибора берётся из DCS, а
 * не из подписи тренажёра: тег на щите тот же, значит и величина та же
 * (например, TE-11312 по DCS — кислота НА ВХОДЕ охладителя EX-11301, хотя
 * тренажёр подписал её «после EX-11301»).
 *
 * Правило сопоставления:
 *   1. номер прибора (5 цифр) и буква суффикса (A/B/C) совпадают;
 *   2. совпадает измеряемая величина: первая буква тега (P, T, F, L, A …), а
 *      pH (PHT) и перепад (PDT) — отдельные классы, их с давлением не путаем;
 *   3. единицы приводятся только по таблице UNIT ниже; если перевода нет, позиция
 *      не привязывается — лучше «типовое значение тренажёра» с пометкой, чем
 *      неверное число.
 * Исключения (анализатор на трубе с тремя величинами, расход серы в т/ч) — в EXPLICIT.
 *
 * Итог: { позиция щита: { key, k, tag, unit } } — key читается SIM.get(key),
 * число умножается на k. Позиции без привязки показывают типовое значение
 * тренажёра серым курсивом.
 */

// перевод единиц модели в единицы щита: [из, в] → множитель
const UNIT = {
  'нм³/ч>кнм³/ч': 1e-3,
  'кг/ч>т/ч': 1e-3,
  'т/ч>кг/ч': 1e3,
  'МПа>кПа': 1e3,
  'кПа>МПа': 1e-3,
  '%>% об.': 1,
  '% об.>%': 1,
  'мкСм>мкСм/см': 1,
};

// исключения: позиция щита → прибор модели (или ключ модели с единицей)
const EXPLICIT = {
  // анализатор отходящих газов ARA-11304 на трубе SK-11301: одна позиция — три величины
  AIA_11304: { tag: 'AIA-11304-SO2' },
  AIA_11304B: { tag: 'AIA-11304-O2' },
  AIA_11304C: { tag: 'AIA-11304-F' },
  AIA_11304P: { tag: 'AIA-11304-P' },   // давление и температура на трубе — поток 24 PFD
  AIA_11304T: { tag: 'AIA-11304-T' },
  // расход серы на форсунки: прибор FT-11202 в DCS — м³/ч, щит показывает т/ч.
  // Берём массовый расход потока PFD 50 (жидкая сера на печь), а не пересчёт плотности.
  FICQ_11202: { key: 'pfd:50:t_h', unit: 'т/ч', tag: 'FT-11202' },
  // FIT-12301D (линия SA-12327, P&ID 3147-5G123-03): в таблице DCS — общей строкой «FT-12301A/B/C/D»,
  // на светлой схеме прибора D нет; расход считает модель склада 123
  FI_12301D: { key: 'tag:FT-12301D', unit: 'м³/ч', tag: 'FT-12301D' },
};

/** Класс измеряемой величины по буквам тега */
function measure(letters) {
  if (/^PH/.test(letters)) return 'PH';
  if (/^PD/.test(letters)) return 'PD';
  return letters[0];
}

/** Позиция щита или тег DCS → { m, num, suf } */
function parse(tag) {
  const t = String(tag).replace(/_[12]$/, '');            // TE_11229A_1: «_1/_2» — верх/низ, номер тот же
  const r = /^([A-Z]+)[-_](\d{5}|\d{3}\.\d{3})([A-C])?(?:\/[A-C])?$/.exec(t);
  return r ? { m: measure(r[1]), num: r[2], suf: r[3] || '' } : null;
}

function factor(from, to) {
  if ((from || '') === (to || '')) return 1;
  // у позиции нет единицы на щите (рисуется без неё) — число модели как есть
  if (!to) return 1;
  const k = UNIT[from + '>' + to];
  return k == null ? null : k;
}

/**
 * @param {Array<[string,string]>} tags  позиции щита: [позиция, единица щита]
 * @param {Array<{tag,value,unit}>} instr приборы сводной схемы (scheme/dept-all.json)
 * @returns {{bind: Object, skipped: Object}}
 */
function build(tags, instr) {
  const byTag = new Map();
  const byNum = new Map();
  for (const i of instr || []) {
    if (!i || !i.tag || !i.value) continue;
    byTag.set(i.tag, i);
    const p = parse(i.tag);
    if (!p) continue;
    const k = p.m + p.num;
    if (!byNum.has(k)) byNum.set(k, []);
    byNum.get(k).push({ i, suf: p.suf, pair: /\/[A-C]$/.test(i.tag) });
  }
  const bind = {}, skipped = {};
  for (const [pos, unit] of tags || []) {
    const ex = EXPLICIT[pos];
    if (ex && ex.key) {
      const k = factor(ex.unit, unit);
      if (k == null) { skipped[pos] = 'единицы: ' + ex.unit + ' → ' + unit; continue; }
      bind[pos] = { key: ex.key, k, tag: ex.tag, unit };
      continue;
    }
    let it = ex && ex.tag ? byTag.get(ex.tag) : null;
    if (!it) {
      const p = parse(pos);
      const list = p && byNum.get(p.m + p.num);
      if (!list) { skipped[pos] = 'прибора нет в модели'; continue; }
      // под одним номером бывают и прибор, и аппарат (PT-11504 и насос PP-11504 с током, А):
      // берём только те, чьи единицы переводятся в единицы щита
      const ok = list.filter((x) => factor(x.i.unit, unit) != null);
      if (!ok.length) { skipped[pos] = 'единицы: ' + list.map((x) => x.i.unit || '—').join('/') + ' → ' + (unit || '—'); continue; }
      // суффикс: точный → пара «A/B» → без суффикса
      const hit = ok.find((x) => x.suf === p.suf && !x.pair)
        || ok.find((x) => x.pair && (p.suf === 'A' || p.suf === 'B' || p.suf === ''))
        || ok.find((x) => x.suf === '');
      if (!hit) { skipped[pos] = 'другой суффикс прибора'; continue; }
      it = hit.i;
    }
    const k = factor(it.unit, unit);
    if (k == null) { skipped[pos] = 'единицы: ' + (it.unit || '—') + ' → ' + (unit || '—'); continue; }
    bind[pos] = { key: it.value, k, tag: it.tag, unit };
  }
  return { bind, skipped };
}

/** Значения для щита: { позиция: число | null } */
function values(bind, get) {
  const out = {};
  for (const pos of Object.keys(bind)) {
    const b = bind[pos];
    let v = null;
    try { v = get(b.key); } catch (e) { v = null; }
    out[pos] = typeof v === 'number' && isFinite(v) ? v * b.k : null;
  }
  return out;
}

// единицы таблицы DCS → единицы приложения
const DCS_UNIT = {
  '℃': '°C', 'KPa': 'кПа', 'MPa': 'МПа', 'MPa(G)': 'МПа', 'm3/h': 'м³/ч', 'm 3/h': 'м³/ч',
  'Nm3/h': 'нм³/ч', 'T/h': 'т/ч', 't/h': 'т/ч', 'kg/h': 'кг/ч', 'mm': 'мм', '%': '%',
  'Vol%': '% об.', 'mg/Nm3': 'мг/нм³', 'PH': 'pH', 'μs/cm': 'мкСм/см',
};

/**
 * Уставки тревог позиций по таблице мониторинга DCS 3147-5N100-03 (H, HH, L, LL).
 * Уставки тренажёра типовые («???» на фото DCS), поэтому у привязанной позиции
 * они заменяются уставками DCS, а если в DCS уставки нет — тревоги нет.
 * @returns {{ позиция: [L, H, LL, HH] }}
 */
function limits(bind, signals) {
  const out = {};
  const S = signals || {};
  for (const pos of Object.keys(bind)) {
    const b = bind[pos];
    const t = b.tag || '';
    const d = S[t] || S[t.replace(/\/[A-C]$/, '')] || S[t.replace(/[A-C]\/[A-C]$/, '')]
      || S[t.replace(/-(SO2|O2|F|T|P)$/, '')];
    if (!d) { out[pos] = [null, null, null, null]; continue; }
    const k = factor(DCS_UNIT[d.unit] || d.unit, b.unit);
    if (k == null) { out[pos] = [null, null, null, null]; continue; }
    const f = (v) => (v == null || !isFinite(v) ? null : v * k);
    out[pos] = [f(d.L), f(d.H), f(d.LL), f(d.HH)];
  }
  return out;
}

const API = { build, values, limits, parse, UNIT, EXPLICIT, DCS_UNIT };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TmkShieldBind = API;
})();
