'use strict';
/*
 * Ручной ввод на приборе → процесс (замечание Max 23.12.2026: «изменение параметра вручную должно
 * оказывать воздействие на последующую цепочку»). Раньше ввод подменял число только на экране:
 * 25 т/ч на весах WT-12101B не меняли ни плавления, ни печи.
 *
 * Роль прибора решает, что делает ввод:
 *   set   — величину задаёт оператор (подача лент, сера на печь, воздух, давление пара обогрева, промывная
 *           вода): ввод меняет задание, дальше считает модель; «СНЯТЬ» возвращает прежнее задание;
 *   level — уровень: ввод меняет запас в аппарате один раз, дальше уровень снова ведёт баланс;
 *   null  — следствие процесса (температура, давление, концентрация): своего задания у величины в модели нет,
 *           ввод — показание датчика. На него отвечают тревоги и блокировки (S.force в scheme.html).
 *
 * Пределы ввода — паспорта и проект: лента 0…70 т/ч (3147-5Hg121-06), воздух 70…130 % проекта (как у ползунка),
 * уровни — размеры аппаратов соответствующих моделей.
 *
 * Модуль ничего не знает про DOM; работает и в Node, и в браузере (self.TwinManual).
 */
(function () {
  const isNode = typeof module !== 'undefined' && module.exports;
  const Points = isNode ? require('./points.js') : self.TwinPoints;
  const Feed = isNode ? require('./feed.js') : self.TwinFeed;
  const Storage = isNode ? require('./storage.js') : self.TwinStorage;
  const Acid = isNode ? require('./acidstore.js') : self.TwinAcidStore;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const RHO_S = 1.7923;                    // т/м³, жидкая сера 135 °C, PFD поток 50
  const LOOPS = { 'p05:': 'PV-11105', 'flow:tower': 'HV-11101' };
  const BASIN = { 'LT-13101': '131', 'LT-13301': '133', 'LT-13401': '134' };

  /** @param {object} m { base, line, parts } — модели makeAllSim (scheme.html) */
  function create(m) {
    const done = Object.create(null);      // ключ → { kind, v, undo, tag }
    const line = m.line && m.line.line;
    const man = { furnace: null };         // ручное задание серы на печь, т/ч (twin/chain.js)

    /** Чем станет ввод по этому ключу: { kind, apply(v), undo() } или null — показание датчика */
    function route(key) {
      const k = String(key || ''), tag = k.replace(/^(tag|level):/, '');
      let q = /^conv:(CV-12101[AB])$/.exec(k);
      if (q && m.base) {
        const t = q[1], sp = m.base.sp(t), run = m.base.isRunning(t);
        return { kind: 'set', what: 'подача ленты ' + t,
          apply(v) { m.base.setSp(t, v); if (v > 0) m.base.setRunning(t, true); },
          undo() { m.base.setSp(t, sp); m.base.setRunning(t, run); } };
      }
      if (LOOPS[k] && m.base) {
        const t = LOOPS[k], sp = m.base.sp(t);
        return { kind: 'set', what: 'задание ' + t, apply: (v) => m.base.setSp(t, v), undo: () => m.base.setSp(t, sp) };
      }
      if (tag === 'FT-11202' && line) {
        return { kind: 'set', what: 'подача серы на печь', apply(v) { man.furnace = Math.max(0, v * RHO_S); }, undo() { man.furnace = null; } };
      }
      if (tag === 'FT-11301' && m.line) {
        const was = m.line.air(), design = line.graph.streams.get('4').design.gas.wet;
        return { kind: 'set', what: 'расход воздуха', apply: (v) => m.line.setAir(v / design), undo: () => m.line.setAir(was) };
      }
      const lvl = levelSetter(tag);
      return lvl ? { kind: 'level', what: 'запас в аппарате', apply: lvl, undo() {} } : null;
    }

    function levelSetter(tag) {
      if (/^LT-1110[1-7]$/.test(tag) && m.base && m.base.setLevel) return (v) => m.base.setLevel(tag, v);
      if (/^LT-12201A?$/.test(tag) && line) return (v) => line.feed.setFill(v / (Storage.DESIGN.hTank * 1000));
      if (/^LT-12301[AB]?(\/B)?$/.test(tag) && m.parts['123']) return (v) => m.parts['123'].setLevel(v / Acid.DESIGN.hTank);
      if (BASIN[tag] && m.parts[BASIN[tag]]) return (v) => m.parts[BASIN[tag]].setLevel(v);
      if (/^LT-11401/.test(tag) && m.line && m.line.setDrumLevel) return (v) => m.line.setDrumLevel(v);
      if (/^LT-114\.151/.test(tag) && m.line && m.line.setDeaerLevel) return (v) => m.line.setDeaerLevel(v);
      const tank = { 'LT-11301': 'VE-11301', 'LGT-11301': 'VE-11301', 'LT-11302': 'VE-11302' }[tag];
      if (tank && line) return (v) => line.plant.setLevel(tank === 'VE-11301' ? 1 : 2, 100 * Points.tankFrac(tank, v));
      return null;
    }

    return {
      man,
      /** Как подействует ввод: 'set' | 'level' | 'sensor' — для подсказки в панели */
      kind(key) { const r = route(key); return r ? r.kind : 'sensor'; },
      what(key) { const r = route(key); return r ? r.what : ''; },
      /** Применить ввод к процессу. false — это показание датчика, его держит вызывающий. */
      apply(key, v) {
        const x = +v;
        if (!isFinite(x)) return true;
        const old = done[key], r = route(key);
        if (!r) return false;
        r.apply(x);
        // повторный ввод: «СНЯТЬ» возвращает задание, которое было до первого
        done[key] = { kind: r.kind, v: x, undo: old && old.kind === 'set' ? old.undo : r.undo };
        return true;
      },
      /** Снять ввод: задание возвращается к прежнему; запас в аппарате назад не меняется */
      undo(key) { const d = done[key]; if (!d) return false; d.undo(); delete done[key]; return true; },
      active: (key) => (done[key] ? done[key].kind : null),
      value: (key) => (done[key] ? done[key].v : null),
      list: () => Object.keys(done).map((key) => ({ key, kind: done[key].kind, v: done[key].v })),
    };
  }

  const API = { create };
  if (isNode) module.exports = API;
  else self.TwinManual = API;
})();
