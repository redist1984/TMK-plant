/* Блокировки проекта на щите DCS «Схем»: срабатывают по расчёту модели.
 *
 * Раньше кнопки блокировок проекта на щите были справкой: условие и действия из логических
 * схем (twin/interlocks.data.js), но сама блокировка не срабатывала. Здесь она заведена в модель:
 *   – сигналы причин берутся из сводной модели «Схем» по тегу DCS (LIAS-11101 → уровень LT-11101);
 *   – условие, связка (или / и / 2 из 3), латч до сброса — вычислитель twin/logic.js, тот же,
 *     что во вкладке «Двойник»; уставки «**» ищутся в таблице DCS, не нашлись — «нет данных»;
 *   – действие «stop» останавливает механизм в модели и не даёт пустить его до сброса,
 *     «open» / «switch» ставят клапан щита в положение по логической схеме, «info» — только сигнал.
 * Сигнала в модели нет — статус «нет данных», и блокировка ничего не делает: модель не
 * «выдумывает» срабатывание.
 *
 * Модуль не знает про DOM и время: шаг задаёт страница (общий таймер «Схем»).
 */
(function () {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const Logic = isNode ? require('../twin/logic.js') : self.TwinLogic;
  const State = isNode ? require('../twin/state.js') : self.TwinState;
  const Sig = isNode ? require('../twin/ilk-signals.js') : self.TwinIlkSignals;
  const expand = State && State.expandTag ? State.expandTag : (t) => [t];

  /** Ключ прибора: буква величины + номер (LIAS-11101 и LT-11101 — один контур). */
  const instrKey = (tag) => { const m = /^([A-Z])[A-Z]*-(.+)$/.exec(String(tag || '')); return m ? m[1] + '-' + m[2] : null; };

  /**
   * Ключи модели для тега причины. keymap — { тег или ключ прибора: ключ модели } из приборов
   * схем отделений (scheme/dept-all.json: CT-11101 → 'ct:'); затем уровень 'level:LT-…'
   * и прибор той же величины 'tag:PT-…'.
   */
  function keysFor(tag, keymap) {
    const m = /^([A-Z]+)-(.+)$/.exec(String(tag || ''));
    if (!m) return ['tag:' + tag];                                // приборы турбины без дефиса: TIE4200, PS3211
    const L = m[1][0], num = m[2], out = [];
    if (keymap) { if (keymap[tag]) out.push(keymap[tag]); const k = keymap[instrKey(tag)]; if (k) out.push(k); }
    if (L === 'L') out.push('level:LT-' + num, 'tag:LT-' + num, 'level:LT-' + num.replace(/[AB]$/, 'A,B'));   // LIAS-114.151B — строка DCS «LT-114.151A,B»
    else out.push('tag:' + L + 'T-' + num);                       // PT-11405, CT-…
    out.push('tag:' + tag);
    return out;
  }
  /** Карта ключей из приборов схем: [{ tag, value }] → { тег: ключ, ключ прибора: ключ } */
  function keymapOf(instr) {
    const map = {};
    for (const i of instr || []) {
      if (!i || !i.tag || typeof i.value !== 'string' || !i.value) continue;
      if (!map[i.tag]) map[i.tag] = i.value;
      const k = instrKey(i.tag);
      if (k && !map[k]) map[k] = i.value;
    }
    return map;
  }

  /** Сигналы причин из модели: { тег: число }. Нет числа — тега в состоянии нет («нет сигнала»). */
  function stateFor(items, get, keymap) {
    const st = {};
    for (const it of items) for (const c of it.causes || []) for (const t of expand(c.tag)) {
      if (t in st) continue;
      for (const k of keysFor(t, keymap)) {
        let v = null;
        try { v = get(k); } catch (e) { v = null; }
        if (typeof v === 'number' && isFinite(v)) {
          // PS3211 в таблице DCS — МПа, на логической схеме — кПа
          st[t] = t === 'PS3211' && c.cond && c.cond.unit === 'кПа' ? v * 1000 : v;
          break;
        }
      }
    }
    return st;
  }

  /**
   * @param {object} data twin/interlocks.data.js
   * @param {string[]} ids блокировки, заведённые на щит (tools/shield-audit.js → PROJECT_ILK)
   */
  function create(data, ids) {
    const items = Sig.normalize((data && data.items || []).filter((x) => ids.indexOf(x.id) >= 0));
    const held = {};                       // «открыть/закрыть» по двум уставкам: положение между ними
    const mem = Logic.makeMemory();
    let last = null, keymap = null;
    return {
      items,
      /**
       * Шаг: get — чтение модели по ключу, isRunning — состояние механизма. Возвращает
       *   list   — состояние каждой блокировки (для щита),
       *   stop   — механизмы, которые держит остановленными сработавшая блокировка,
       *   valves — положение клапанов по сработавшим/несработавшим блокировкам, %.
       */
      step(get, isRunning) {
        const st = Object.assign(Sig.signals(get, isRunning), stateFor(items, get, keymap)) /* показание и ручной ввод главнее паспортной нормы */;
        const r = Logic.evaluate({ items }, st, mem, { honourBypass: true });
        const stop = [], valves = {};
        for (const x of r.list) {
          const it = items.find((q) => q.id === x.id);
          // x.effects — действия сработавшей блокировки (у ступени «сигнал» остановов среди них нет)
          for (const e of x.effects) {
            if (e.action === 'stop') stop.push.apply(stop, expand(e.tag).map(Sig.target));
            if (e.action === 'open') valves[e.tag] = 100;
            if (e.action === 'close') valves[e.tag] = 0;
          }
          // «switch»: два отсечных клапана по одному условию (CSV-11101A/B) — сработала: первый
          // открыт, второй закрыт; не сработала — наоборот. Один клапан: открыт / закрыт.
          const sw = (it.effects || []).filter((e) => e.action === 'switch');
          // один клапан, две уставки уровня (LSV-13101/13301/13401): нижняя открывает, верхняя закрывает,
          // между ними клапан стоит, где был; до первого срабатывания положение неизвестно
          const byText = it.causes.map((c) => (/открыть/.test(c.cond.text) ? 100 : /закрыть/.test(c.cond.text) ? 0 : null));
          if (sw.length === 1 && byText.every((v) => v !== null)) {
            if (x.status === 'bypassed') continue;
            x.causes.forEach((c, i) => { if (c.ok) held[it.id] = byText[i]; });
            if (held[it.id] != null) valves[sw[0].tag] = held[it.id];
          } else if (sw.length && (x.status === 'active' || x.status === 'latched' || x.status === 'idle')) {
            sw.forEach((e, i) => { valves[e.tag] = (i === 0) === !!x.fired ? 100 : 0; });
          }
        }
        last = {
          list: r.list.map((x) => ({ id: x.id, status: x.status, fired: x.fired, reset: x.reset,
            causes: x.causes.map((c) => ({ tag: c.tag, ok: c.ok, unknown: !!c.unknown, why: c.why,
              v: expand(c.tag).map((t) => (t in st ? st[t] : null)) })) })),
          stop, valves, state: st,
        };
        return last;
      },
      /** Кнопка сброса (PB-REST / RESET): латч снимается; причина ещё есть — сработает снова. */
      reset(id) { Logic.reset(mem, id); },
      setKeys(map) { keymap = map; },
      bypass(id, on) { Logic.bypass(mem, id, on); },
      last: () => last,
    };
  }

  const API = { create, keysFor, stateFor, keymapOf, instrKey };
  if (isNode) module.exports = API;
  else self.TmkShieldIlk = API;
})();
