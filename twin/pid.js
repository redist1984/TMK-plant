'use strict';
/*
 * ПИД-регулятор для контуров двойника.
 *
 * Как на щите: задание SP, измерение PV, выход OP 0…100 %, режимы АВТО и
 * РУЧН., ограничение выхода, защита интегратора от насыщения (условное
 * интегрирование) и безударный переход между режимами.
 *
 * Важно: выход в АВТО считается в абсолютной форме, а интегратор при пуске
 * берётся равным начальному выходу — иначе при нулевом рассогласовании
 * регулятор «уводил» бы клапан в ноль.
 *
 *   const pid = TwinPid.create({ kp: 0.6, ki: 0.05, dir: -1, sp: 1500, op: 55 });
 *   pid.update(1500, 1400, 1);      // SP, PV, шаг в секундах → OP
 *   pid.setMode('M'); pid.setOp(40); // ручной режим
 *
 * Файл годится и как модуль Node, и как <script> — поэтому IIFE.
 */
(function () {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function create(opt) {
    const o = opt || {};
    const K = {
      kp: o.kp != null ? o.kp : 0.5,
      ki: o.ki != null ? o.ki : 0.02,
      kd: o.kd != null ? o.kd : 0,
      outMin: o.outMin != null ? o.outMin : 0,
      outMax: o.outMax != null ? o.outMax : 100,
      dir: o.dir != null ? o.dir : 1,          // 1 — прямая, -1 — обратная
      band: o.band != null ? o.band : 0,       // зона нечувствительности
    };

    const op0 = o.op != null ? o.op : 50;
    const st = {
      mode: o.mode === 'M' ? 'M' : 'A',
      op: clamp(op0, K.outMin, K.outMax),
      integral: clamp(op0, K.outMin, K.outMax),   // начальный выход = рабочая точка
      prevPv: null,
      sp: o.sp != null ? o.sp : 0,
    };

    function update(sp, pv, dt) {
      if (sp != null) st.sp = sp;
      const step = Math.max(1e-6, dt || 1);

      if (st.mode === 'M') {
        st.prevPv = pv;
        return st.op;
      }

      let err = (st.sp - pv) * K.dir;
      if (Math.abs(err) < K.band) err = 0;

      const p = K.kp * err;
      let d = 0;
      if (K.kd && st.prevPv != null) d = -K.kd * (pv - st.prevPv) / step;
      st.prevPv = pv;

      // условное интегрирование: копим, только если выход не насыщен
      const iNext = clamp(st.integral + K.ki * err * step, K.outMin, K.outMax);
      const rawNext = p + iNext + d;
      if (rawNext <= K.outMax && rawNext >= K.outMin) {
        st.integral = iNext;
      } else if ((rawNext > K.outMax && err < 0) || (rawNext < K.outMin && err > 0)) {
        st.integral = iNext;      // выход в другую сторону — интегрировать можно
      }
      // иначе интегратор заморожен

      st.op = clamp(p + st.integral + d, K.outMin, K.outMax);
      return st.op;
    }

    return {
      update,
      state: st,
      gains: K,
      setMode(m) {
        if (m === st.mode) return;
        if (m === 'M') {
          st.mode = 'M';
        } else {
          st.integral = st.op;      // безударный возврат: подхватываем выход
          st.prevPv = null;
          st.mode = 'A';
        }
      },
      mode() { return st.mode; },
      setOp(v) { if (st.mode === 'M') st.op = clamp(v, K.outMin, K.outMax); },
      op() { return st.op; },
      sp() { return st.sp; },
      setSp(v) { st.sp = v; },
    };
  }

  const API = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else self.TwinPid = API;
})();
