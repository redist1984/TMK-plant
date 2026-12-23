'use strict';
/*
 * Проверки ПИД-регулятора.
 * Смысл: контур выходит на задание, не улетает за ограничения, интегратор
 * не накручивается, переход АВТО/РУЧН без рывка.
 */

const P = require('./pid.js');

let failed = 0;
const ok = (n, c, e) => {
  if (!c) failed++;
  console.log((c ? 'OK  ' : 'ПЛОХО') + ' ' + n + (e ? ' — ' + e : ''));
};

/* Бак: приток постоянный, отбор — через клапан, ход которого задаёт регулятор */
function tank(level) {
  return {
    level: level,
    step(qIn, op, dt) {
      // саморегулирование: чем выше уровень, тем больше слив
      const out = (op / 100) * qIn + 0.05 * (this.level - 1200);
      this.level += (qIn - out) * dt * 0.5;
      return this.level;
    },
  };
}

// 1. Контур уровня выходит на задание (обратное действие: больше уровень — больше отбор)
{
  const pid = P.create({ kp: 0.6, ki: 0.05, dir: -1, sp: 1500, op: 55 });
  const t = tank(1200);
  for (let i = 0; i < 3000; i++) {
    const op = pid.update(1500, t.level, 1);
    t.step(30, op, 1);
  }
  ok('уровень вышел на задание 1500', Math.abs(t.level - 1500) < 40, t.level.toFixed(0) + ' мм');
  ok('выход в рабочем диапазоне', pid.op() > 0 && pid.op() < 100, pid.op().toFixed(1) + ' %');
}

// 2. Выход не выходит за ограничения при большом рассогласовании
{
  const pid = P.create({ kp: 10, ki: 5, sp: 2000, op: 50 });
  for (let i = 0; i < 500; i++) pid.update(2000, 0, 1);
  ok('выход не больше 100 %', pid.op() <= 100 + 1e-9, pid.op().toFixed(1) + ' %');
  ok('интегратор не накручен', Math.abs(pid.state.integral) <= 100, Math.round(pid.state.integral));
}

// 3. Обратное действие: выход ведёт себя противоположно измерению
{
  const a = P.create({ kp: 1, ki: 0, dir: -1, sp: 100, op: 50 });
  const b1 = a.update(100, 100, 1);
  const b2 = a.update(100, 150, 1);
  ok('при нулевом рассогласовании выход держится', Math.abs(b1 - 50) < 1e-9, b1.toFixed(1));
  ok('обратное действие: рост уровня увеличивает отбор', b2 > b1, b1.toFixed(1) + ' → ' + b2.toFixed(1));
}

// 4. Ручной режим держит выход
{
  const pid = P.create({ kp: 1, ki: 0.1, sp: 100, op: 40 });
  pid.setMode('M');
  pid.setOp(70);
  for (let i = 0; i < 100; i++) pid.update(100, 0, 1);
  ok('в РУЧН. выход не меняется', Math.abs(pid.op() - 70) < 1e-9, pid.op().toFixed(1) + ' %');
}

// 5. Безударный возврат в АВТО
{
  const pid = P.create({ kp: 1, ki: 0.1, sp: 100, op: 40 });
  pid.setMode('M');
  pid.setOp(65);
  pid.update(100, 100, 1);
  pid.setMode('A');
  const first = pid.update(100, 100, 1);
  ok('переход в АВТО без рывка', Math.abs(first - 65) < 5, 'было 65 → ' + first.toFixed(1));
}

// 6. Зона нечувствительности
{
  const pid = P.create({ kp: 10, ki: 1, band: 50, sp: 1500, op: 50 });
  const a = pid.update(1500, 1480, 1);
  const b = pid.update(1500, 1480, 1);
  ok('в зоне нечувствительности выход стоит', Math.abs(a - b) < 1e-9, a.toFixed(2) + ' / ' + b.toFixed(2));
}

console.log('');
if (failed) { console.log('ПРОВАЛ: ' + failed); process.exit(1); }
console.log('ПИД работает.');
