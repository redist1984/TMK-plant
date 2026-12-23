'use strict';
/*
 * Журнал событий двойника.
 *
 * Помнит, что произошло: пуск и останов механизмов, смену уставок и режимов,
 * появление и снятие аварий, срабатывание блокировок. Как на щите: у события
 * есть время, тип, тег, текст и признак квитирования.
 *
 *   const j = TwinJournal.create({ size: 200 });
 *   j.add('unit', 'PP-11101A', 'пуск');
 *   j.add('alarm', 'LT-11101', 'аварийно высокий');
 *   j.list()            // все события, новые сверху
 *   j.pending()         // непринятые
 *   j.ack(id)           // квитировать одно
 *   j.ackAll()          // квитировать все
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  const TYPES = {
    unit: { ru: 'механизм', sign: '⚙' },
    sp: { ru: 'уставка', sign: '◎' },
    mode: { ru: 'режим', sign: '⇄' },
    alarm: { ru: 'авария', sign: '⚠' },
    interlock: { ru: 'блокировка', sign: '⛔' },
    process: { ru: 'процесс', sign: '·' },
  };

  function create(opt) {
    const o = opt || {};
    const SIZE = o.size || 300;
    const items = [];
    let seq = 0;

    /** Добавить событие. time — модельное время в секундах (необязательно) */
    function add(type, tag, text, time, extra) {
      const e = {
        id: ++seq,
        type: TYPES[type] ? type : 'process',
        tag: tag || '',
        text: text || '',
        t: time != null ? time : null,
        ack: false,
        extra: extra || null,
      };
      items.unshift(e);
      if (items.length > SIZE) items.length = SIZE;
      return e;
    }

    /** События, новые сверху */
    function list(filter) {
      if (!filter) return items.slice();
      return items.filter((e) => (filter.type ? e.type === filter.type : true)
        && (filter.tag ? e.tag === filter.tag : true)
        && (filter.pending ? !e.ack : true));
    }

    function pending() {
      return items.filter((e) => !e.ack && (e.type === 'alarm' || e.type === 'interlock'));
    }

    function ack(id) {
      const e = items.find((x) => x.id === id);
      if (e) e.ack = true;
      return !!e;
    }

    function ackAll() {
      let n = 0;
      for (const e of items) {
        if (!e.ack && (e.type === 'alarm' || e.type === 'interlock')) { e.ack = true; n++; }
      }
      return n;
    }

    /** Не добавлять одно и то же событие подряд (дребезг) */
    function addOnce(type, tag, text, time, windowSec) {
      const last = items.find((e) => e.type === type && e.tag === tag && e.text === text);
      if (last && time != null && last.t != null && Math.abs(time - last.t) < (windowSec || 30)) return last;
      return add(type, tag, text, time);
    }

    function clear() { items.length = 0; }

    return { add, addOnce, list, pending, ack, ackAll, clear, TYPES, state: { items } };
  }

  const API = { create, TYPES };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinJournal = API;
})();
