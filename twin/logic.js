'use strict';
// Оборачиваем в IIFE: файл подключается и как модуль Node, и как
// обычный <script>, а классические скрипты делят глобальную область.
(function () {
/*
 * Вычислитель блокировок: условие → связка → латч → действие.
 *
 * Правила взяты из interlocks-data.js и схем АСУТП (там видны элементы AND/OR,
 * триггер S/R и кнопки BYPASS / AM / RESET):
 *
 *  - условие аналоговое (сигнал OP уставка) или качественное («остановлена»);
 *  - причины объединяются связкой or / and / 2oo3;
 *  - запись с кнопкой сброса держится (латч) до RESET, без кнопки — самовозврат;
 *  - BYPASS отключает запись целиком, пока включён;
 *  - если сигнала нет или уставка в исходнике закрыта (**, ※) — статус unknown,
 *    а не «в норме»: иначе щит показывал бы спокойствие там, где не знает.
 */

// В Node — require, в браузере state.js подключён отдельным <script> раньше.
const expandTag = (typeof module !== 'undefined' && module.exports)
  ? require('./state.js').expandTag
  : (self.TwinState ? self.TwinState.expandTag : (t) => [t]);

// Уставки из таблицы мониторинга DCS: закрытые в схемах (**) значения ищем там.
const SIGNALS = (typeof module !== 'undefined' && module.exports)
  ? require('./signals.js')
  : (self.TwinSignals || null);

const OPS = {
  '<': (a, b) => a < b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '>=': (a, b) => a >= b,
  '=': (a, b) => Math.abs(a - b) < 1e-9,
};

// «остановлена», «отключён», «закрыт» — условие выполнено, когда сигнала нет
const NEGATIVE = /остановлен|остановлена|отключ|закрыт|не\s+в\s+работе/i;
// «в норме», «готова», «выполнено» — выполнено, когда сигнал есть
const POSITIVE = /в\s+норме|готова|готов\s|выполнено|в\s+положении|запущен|работает/i;

function cmpValue(op, a, b) {
  const fn = OPS[op];
  if (!fn) return null;
  return fn(a, b);
}

/** Проверка одной причины. Возвращает {ok, why, unknown}. */
function checkCause(cause, state) {
  let cond = cause.cond || {};
  let setpointFrom = cond.setpointUnknown ? null : 'scheme';

  // Уставка закрыта в схеме (**): пробуем взять её из таблицы DCS.
  if (cond.setpointUnknown) {
    const sps = SIGNALS ? SIGNALS.setpoints(cond, cause.tag) : [];
    const sp = sps[0];
    if (sps.length > 1) {
      // «выше или ниже уставки»: у каждой стороны своя уставка, срабатывает любая
      const rs = sps.map((x) => checkCause(Object.assign({}, cause, { cond: Object.assign({}, cond, { op: x.op, value: x.value, unit: x.unit, setpointUnknown: false }) }), state));
      const hit = rs.find((x) => x.ok) || rs[0];
      return Object.assign({}, hit, { why: rs.map((x) => x.why).join('; '), setpointFrom: 'dcs' });
    }
    if (sp) {
      cond = Object.assign({}, cond, { op: sp.op, value: sp.value, unit: sp.unit, setpointUnknown: false });
      setpointFrom = 'dcs';
    } else {
      return { ok: null, unknown: true, why: 'уставка закрыта в исходнике и не найдена в таблице DCS', setpointFrom: null };
    }
  }
  const tags = expandTag(cause.tag);
  const values = tags.map((t) => state[t]);
  const missing = tags.filter((t, i) => values[i] === undefined);
  if (missing.length === tags.length) {
    return { ok: null, unknown: true, why: 'нет сигнала ' + tags.join(', '), setpointFrom };
  }

  if (cond.type === 'analog') {
    const hit = tags.map((t, i) => {
      const v = values[i];
      if (v === undefined) return null;
      return cmpValue(cond.op, Number(v), cond.value);
    });
    const known = hit.filter((h) => h !== null);
    if (!known.length) return { ok: null, unknown: true, why: 'нет числового сигнала ' + tags.join(', '), setpointFrom };
    // голосование «2 из 3» — внутри одной причины по группе датчиков
    if (cond.voting) {
      const need = cond.voting.k;
      const yes = known.filter(Boolean).length;
      return {
        ok: yes >= need,
        unknown: known.length < cond.voting.n,
        why: `${yes} из ${known.length} ${cond.op} ${cond.value} ${cond.unit || ''}`.trim(),
        setpointFrom,
      };
    }
    return {
      ok: known.some(Boolean),
      unknown: false,
      why: `${cond.op} ${cond.value} ${cond.unit || ''}`.trim(),
      setpointFrom,
    };
  }

  // качественное условие
  const txt = String(cond.text || '');
  const want = NEGATIVE.test(txt) ? false : POSITIVE.test(txt) ? true : true;
  const hits = values.map((v) => (typeof v === 'boolean' ? v === want : Boolean(v) === want));
  return { ok: hits.some(Boolean), unknown: false, why: txt || 'состояние', setpointFrom };
}

/** Объединение причин связкой. */
function combine(join, results) {
  // В исходнике «2 из 3» бывает записано и в связке, и внутри условия
  // («2 из 3 выше 150 мм» при одной причине-группе). Если причина одна,
  // связка ничего не решает: голосование уже учтено в самой причине.
  if (results.length === 1) return { ok: results[0].ok, unknown: results[0].unknown };
  const known = results.filter((r) => r.ok !== null);
  const yes = known.filter((r) => r.ok).length;
  if (!known.length) return { ok: null, unknown: true };
  if (join === 'and') {
    // одна невыполненная причина решает исход; все известные выполнены, а часть неизвестна — не знаем
    if (yes < known.length) return { ok: false, unknown: known.length < results.length };
    return known.length < results.length ? { ok: null, unknown: true } : { ok: true, unknown: false };
  }
  if (join === '2oo3') return { ok: yes >= 2, unknown: known.length < 3 };
  return { ok: yes > 0, unknown: false };  // or
}

function makeMemory() {
  return { latched: {}, bypassed: {}, manual: {} };
}

/**
 * @param {object} data twin/interlocks.data.js
 * @param {object} state сигналы
 * @param {object} mem память между вызовами (латчи, bypass)
 * @param {object} [opts] { honourBypass: true }
 */
function evaluate(data, state, mem, opts) {
  mem = mem || makeMemory();
  const honourBypass = !(opts && opts.honourBypass === false);
  const out = [];
  const effects = [];

  for (const it of data.items) {
    if (honourBypass && (mem.bypassed[it.id] || mem.manual[it.id] === 'bypass')) {
      out.push({ id: it.id, title: it.title, kind: it.kind, sheet: it.sheet, join: it.join, status: 'bypassed', fired: false, reset: !!it.reset, causes: [], effects: [], detail: 'отключена оператором (BYPASS)' });
      continue;
    }

    const causes = it.causes.map((c) => Object.assign({ tag: c.tag, text: c.cond.text }, checkCause(c, state)));
    // ступень «сигнал» (cause.stage === 'alarm') не останавливает: только действия info, без латча
    const isAlarm = (c, i) => it.causes[i].stage === 'alarm';
    const warn = causes.filter(isAlarm);
    const trip = causes.filter((c, i) => !isAlarm(c, i));
    let comb = combine(it.join, trip);
    if (comb.ok === null && warn.some((c) => c.ok !== null)) comb = { ok: false, unknown: true };
    const warned = warn.some((c) => c.ok);

    let status;
    let fired = false;
    if (comb.ok === null) {
      status = 'unknown';
    } else if (comb.ok) {
      fired = true;
      if (it.reset) {
        mem.latched[it.id] = true;
        status = 'latched';
      } else {
        status = 'active';
      }
    } else if (mem.latched[it.id]) {
      status = 'latched';
      fired = true;                       // держится до сброса
    } else if (warned) {
      status = 'active';
      fired = true;
    } else {
      status = 'idle';
    }

    const signalOnly = fired && warned && !comb.ok && !mem.latched[it.id];
    // cause.only — причина вызывает не все действия записи, а названные (T-01: у каждого насоса своя уставка)
    const hits = it.causes.filter((c, i) => causes[i].ok);
    const only = hits.length && hits.every((c) => c.only) ? [].concat(...hits.map((c) => c.only)) : null;
    const eff = fired ? it.effects.filter((e) => (!signalOnly || e.action === 'info') && (!only || only.includes(e.tag))).map((e) => ({ tag: e.tag, action: e.action, text: e.text })) : [];
    if (eff.length) effects.push({ id: it.id, title: it.title, kind: it.kind, effects: eff });

    out.push({ id: it.id, title: it.title, kind: it.kind, sheet: it.sheet, join: it.join, status, fired, reset: !!it.reset, causes, effects: eff });
  }

  return {
    list: out,
    effects,
    counts: {
      active: out.filter((x) => x.status === 'active').length,
      latched: out.filter((x) => x.status === 'latched').length,
      bypassed: out.filter((x) => x.status === 'bypassed').length,
      unknown: out.filter((x) => x.status === 'unknown').length,
      idle: out.filter((x) => x.status === 'idle').length,
      total: out.length,
    },
  };
}

/** Сброс латча (кнопка RESET на щите). */
function reset(mem, id) {
  if (id) delete mem.latched[id];
  else mem.latched = {};
  return mem;
}

/** Включение/снятие BYPASS. */
function bypass(mem, id, on) {
  if (on) mem.bypassed[id] = true;
  else delete mem.bypassed[id];
  return mem;
}

const API = { evaluate, checkCause, combine, makeMemory, reset, bypass };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TwinLogic = API;
})();
