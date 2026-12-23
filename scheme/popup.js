/* Данные для всплывающих окон «Схем»: карточка у элемента и боковая панель «Подробнее».
 *
 * Модуль ничего не рисует и не считает физику: он собирает то, что уже есть в данных
 * проекта, по тегу элемента:
 *   – строка таблицы мониторинга DCS (twin/dcs-signals.data.js): описание, шкала, уставки;
 *   – норма режима по регламенту, табл. 8.1 (twin/reglament.js → normFor);
 *   – блокировки проекта, где тег стоит причиной или действием (twin/interlocks.data.js);
 *   – история показаний за время работы страницы (кольцевой буфер, шаг задаёт модель).
 * Чего в данных нет — того нет и в окне: функции возвращают null / пустой список,
 * а страница пишет «нет данных». Чисел модуль не придумывает.
 */
(function () {
  'use strict';

  /** Русская часть описания сигнала: в таблице DCS строка «中文\nрусский». */
  function ruDesc(desc) {
    if (!desc) return '';
    const parts = String(desc).split('\n').map((s) => s.trim()).filter(Boolean);
    const ru = parts.filter((s) => /[А-Яа-яЁё]/.test(s));
    return (ru.length ? ru[ru.length - 1] : parts[parts.length - 1]) || '';
  }

  /** Строка таблицы DCS по тегу (только точное совпадение тега). */
  function signal(tag, SIGNALS) {
    const all = SIGNALS && SIGNALS.signals;
    return (all && tag && all[tag]) || null;
  }

  /** Уставки DCS в порядке шкалы; пустой список — уставки в таблице не заданы. */
  function limits(sig) {
    const out = [];
    if (!sig) return out;
    for (const k of ['LL', 'L', 'H', 'HH']) {
      const v = sig[k];
      if (typeof v === 'number' && isFinite(v)) out.push({ k: k, v: v });
    }
    return out;
  }

  /** Единица к общему виду: в таблице DCS латиница (MPa, mm, ℃), на схемах — русские. */
  function unitKey(u) {
    if (u == null) return '';
    const k = String(u).replace(/\s+/g, '').replace(/\(G\)$/i, '').toLowerCase();
    const map = { 'mpa': 'мпа', 'kpa': 'кпа', 'mm': 'мм', '℃': '°c', 'm3/h': 'м³/ч', 't/h': 'т/ч',
      'kg/h': 'кг/ч', 'nm3/h': 'нм³/ч', 'mg/nm3': 'мг/нм³', 'vol%': '%', 'μs/cm': 'мксм', 'мксм/см': 'мксм',
      'ph': 'ph', 'м3/ч': 'м³/ч', 'нм3/ч': 'нм³/ч' };
    return map[k] || k;
  }

  /**
   * Можно ли сравнивать показание схемы с уставками DCS: только при одной единице.
   * Иначе уставки показываем как есть, с единицей таблицы, но показание по ним не красим.
   */
  function sameUnit(a, b) { return unitKey(a) !== '' && unitKey(a) === unitKey(b); }

  /**
   * Состояние показания: 'bad' — за уставкой DCS, 'warn' — вне нормы регламента,
   * 'ok' — в норме, 'none' — сравнивать не с чем или показания нет.
   */
  function state(v, norm, sig) {
    if (v == null || !isFinite(v)) return 'none';
    const lim = limits(sig);
    for (const l of lim) {
      if ((l.k === 'LL' || l.k === 'L') && v <= l.v) return 'bad';
      if ((l.k === 'HH' || l.k === 'H') && v >= l.v) return 'bad';
    }
    if (norm && norm.check !== false && norm.lo != null && norm.hi != null) {
      return (v < norm.lo || v > norm.hi) ? 'warn' : 'ok';
    }
    return lim.length ? 'ok' : 'none';
  }

  /* --- сопоставление тегов с перечнем блокировок ----------------------------- */

  /** «PP-11101A/B» → [PP-11101A, PP-11101B]; «A и B», «A / B» — отдельные теги. */
  function expand(tag) {
    const out = [];
    for (const part of String(tag || '').split(/\s+и\s+|\s+\/\s+/)) {
      const t = part.trim();
      if (!t) continue;
      const m = /^(.*?)([A-Z])((?:\/[A-Z])+)$/.exec(t);
      if (m) {
        out.push(m[1] + m[2]);
        for (const s of m[3].split('/').filter(Boolean)) out.push(m[1] + s);
        out.push(m[1].replace(/[-.]$/, ''));     // «PP-11101A/B» относится и к «PP-11101»
      } else out.push(t);
    }
    return out;
  }

  /** Ключ прибора: буква измеряемой величины + номер. LIAS-11101 и LT-11101 — один контур. */
  function instrKey(tag) {
    const m = /^([A-Z])[A-Z]*-(.+)$/.exec(String(tag || ''));
    return m ? m[1] + '-' + m[2] : null;
  }

  /**
   * Блокировки проекта, связанные с тегом.
   * kind 'instr' — тег прибора: ищем среди причин (по букве величины и номеру);
   * иначе тег аппарата: ищем среди действий, «применяется к» и оборудования листа.
   * Возвращает [{ item, role: 'cause' | 'effect' | 'equip' }].
   */
  function interlocksFor(tag, ILK, kind) {
    const items = (ILK && ILK.items) || [];
    const out = [];
    if (!tag) return out;
    const key = instrKey(tag);
    for (const it of items) {
      let role = null;
      if (kind === 'instr') {
        for (const c of it.causes || []) {
          if (expand(c.tag).some((t) => t === tag || (key && instrKey(t) === key))) { role = 'cause'; break; }
        }
      } else {
        const has = (list) => (list || []).some((x) => expand(x.tag || x).indexOf(tag) >= 0);
        if (has(it.effects) || has(it.applied)) role = 'effect';
        else if (has(it.equip)) role = 'equip';
      }
      if (role) out.push({ item: it, role: role });
    }
    return out;
  }

  /**
   * Выполнено ли условие причины при показании v.
   * 'trip' — выполнено, 'ok' — нет, 'unknown' — сравнить нельзя: дискретный сигнал,
   * уставка в проекте не задана («**») или нет показания.
   */
  function condState(cond, v) {
    if (!cond || cond.type !== 'analog' || cond.setpointUnknown) return 'unknown';
    if (typeof cond.value !== 'number' || v == null || !isFinite(v)) return 'unknown';
    switch (cond.op) {
      case '<': return v < cond.value ? 'trip' : 'ok';
      case '>': return v > cond.value ? 'trip' : 'ok';
      case '≤': case '<=': return v <= cond.value ? 'trip' : 'ok';
      case '≥': case '>=': return v >= cond.value ? 'trip' : 'ok';
      default: return 'unknown';
    }
  }

  /** Парный агрегат: PP-11101A ↔ PP-11101B. Третьего (C) и одиночных не трогаем. */
  function pairTag(tag) {
    const m = /^(.+)([AB])$/.exec(String(tag || ''));
    return m ? m[1] + (m[2] === 'A' ? 'B' : 'A') : null;
  }

  /* --- история показаний ------------------------------------------------------ */

  /** Кольцевой буфер по ключам модели. Точку добавляет страница на каждом шаге модели. */
  function makeHistory(cap) {
    const N = cap || 600;
    const map = Object.create(null);
    return {
      push: function (key, v) {
        if (!key || v == null || !isFinite(v)) return;
        const a = map[key] || (map[key] = []);
        a.push(v);
        if (a.length > N) a.shift();
      },
      get: function (key) { return map[key] || []; },
      clear: function () { for (const k in map) delete map[k]; },
      cap: N,
    };
  }

  /** Пределы оси тренда: данные + (если заданы) норма и уставки, с полем 8 %. */
  function axis(values, extra) {
    let lo = Infinity, hi = -Infinity;
    for (const v of values.concat(extra || [])) {
      if (v == null || !isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (lo === Infinity) return null;
    if (hi === lo) { const d = Math.abs(lo) * 0.05 || 1; lo -= d; hi += d; }
    const pad = (hi - lo) * 0.08;
    return { lo: lo - pad, hi: hi + pad };
  }

  /** Линия тренда для <path d>. Меньше двух точек — пустая строка («нет данных»). */
  function sparkPath(values, w, h, ax) {
    if (!values || values.length < 2 || !ax) return '';
    const n = values.length;
    let d = '';
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w;
      const y = h - ((values[i] - ax.lo) / (ax.hi - ax.lo)) * h;
      d += (i ? 'L' : 'M') + (Math.round(x * 10) / 10) + ' ' + (Math.round(y * 10) / 10);
    }
    return d;
  }

  /** Координата y значения на оси тренда. */
  function yOf(v, h, ax) { return h - ((v - ax.lo) / (ax.hi - ax.lo)) * h; }

  /** Число для показа: до 4 значащих, без хвостов; нет значения — «—». */
  function fmt(v) {
    if (v == null || !isFinite(v)) return '—';
    const a = Math.abs(v);
    const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 3;
    return String(Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).replace('.', ',');
  }

  const API = { ruDesc, signal, limits, unitKey, sameUnit, state, expand, instrKey, interlocksFor, condState,
    pairTag, makeHistory, axis, sparkPath, yOf, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.SchemePopup = API;
})();
