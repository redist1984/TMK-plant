'use strict';
/*
 * Проверка компоновки схемы на наложения.
 *
 * Считает прямоугольники всех элементов (аппараты, приборы, подписи) и
 * сообщает о пересечениях. С флагом --fix расставляет приборы в свободные
 * места рядом с их прежним положением — детерминированно, один и тот же
 * результат при каждом запуске.
 *
 *   node tools/scheme-check.js            проверка
 *   node tools/scheme-check.js --fix      исправить и записать
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = fs.readdirSync(path.join(ROOT, 'scheme')).filter((f) => /^dept-.*\.json$/.test(f));

const CHAR_W = 8.2;        // ширина символа с запасом: реальный текст шире оценки
const TAG_H = 18;          // поле тега
const VAL_H = 18;          // поле значения
const SP_H = 15;           // поле уставки
const NOTE_H = 14;
const PAD = 5;             // зазор между подписями: ближе — уже тесно
const GRID = 10;

/** Прямоугольник прибора — карточка, как в scheme/render.js (cardSize): тег и значение
 *  в строку, шкала нормы регламента, второй прибор пары (pair) — второй строкой */
const { cardSize } = require('../scheme/render.js');
const { normFor } = require('../twin/reglament.js');
function instrRect(it, dept) {
  const guests = dept ? (dept.instr || []).filter((g) => g.pair === it.tag) : [];
  const { w, h } = cardSize([it].concat(guests), normFor);
  return { x: it.x, y: it.y, w, h, tag: it.tag, kind: 'instr' };
}

function eqRect(eq) {
  if (eq.kind === 'note') {
    return { x: eq.x, y: eq.y - 12, w: eq.tag.length * 6, h: NOTE_H, tag: eq.tag, kind: 'note' };
  }
  return { x: eq.x, y: eq.y, w: eq.w || 60, h: eq.h || 40, tag: eq.tag, kind: eq.kind || 'vessel', owner: eq.tag };
}

function overlap(a, b) {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ix > PAD && iy > PAD ? ix * iy : 0;
}

const TEXT_H = 12;
const CHAR = 7.6;

/** Подписи оборудования: тег и название — тоже занимают место на схеме */
function eqTexts(eq, dept) {
  const out = [];
  const t = eq.tag || '';
  const k = eq.kind || 'vessel';
  const w = t.length * CHAR;
  const host = eq.sub && dept ? (dept.equipment || []).find((e) => e.tag === eq.sub) : null;
  if (host && (k === 'pump' || k === 'agitator')) {
    // погружной насос / мешалка бака: тег внутри бака у вала (render.js), 1-я или 2-я строка
    const cx = eq.x + (eq.w || 30) / 2, tw = t.length * 6.4;
    out.push({ x: eq.tag2 ? cx - 6 - tw : cx + 6, y: host.y + (eq.tag2 ? 19 : 5), w: tw, h: 10, tag: t + '·тег', kind: 'text', owner: host.tag });
  } else if ((k === 'pump' || k === 'motor') && (eq.tagSide === 'b' || eq.tagSide === 't')) {
    const tw = t.length * 6.4;
    out.push({ x: eq.x + (eq.w || 30) / 2 - tw / 2, y: eq.tagSide === 'b' ? eq.y + (eq.h || 30) + 4 : eq.y - 16, w: tw, h: TEXT_H, tag: t + '·тег', kind: 'text', owner: eq.tag });
  } else if (k === 'pump' || k === 'agitator' || k === 'motor' || k === 'fan') {
    // тег справа от корпуса
    out.push({ x: eq.x + (eq.w || 30) + 5, y: eq.y + (eq.h || 30) / 2 - 6, w, h: TEXT_H, tag: t + '·тег', kind: 'text', owner: eq.tag });
  } else if (k === 'filter') {
    out.push({ x: eq.x + (eq.w || 100) / 2 - w / 2, y: eq.y + (eq.h || 40) / 2 - 6, w, h: TEXT_H, tag: t + '·тег', kind: 'text', owner: eq.tag });
    if (eq.label) out.push({ x: eq.x, y: eq.y + (eq.h || 40) + 3, w: eq.label.length * CHAR, h: TEXT_H, tag: eq.label, kind: 'label', owner: eq.tag });
  } else if (k === 'conveyor') {
    out.push({ x: eq.x, y: eq.y + (eq.h || 40) + 6, w, h: TEXT_H, tag: t + '·тег', kind: 'text', owner: eq.tag });
  } else {
    out.push({ x: eq.x + 6, y: eq.y + 4, w, h: TEXT_H, tag: t + '·тег', kind: 'text', owner: eq.tag });
    if (eq.label) out.push({ x: eq.x + (eq.w || 100) / 2 - (eq.label.length * CHAR) / 2, y: eq.y + (eq.h || 40) - 14, w: eq.label.length * CHAR, h: TEXT_H, tag: eq.label, kind: 'label', owner: eq.tag });
  }
  return out;
}

function collect(dept) {
  // точка привязки (anchor) не рисуется — ни корпуса, ни тега
  const eq = (dept.equipment || []).filter((e) => e.kind !== 'anchor').map(eqRect);
  const instr = (dept.instr || []).filter((it) => !it.pair).map((it) => instrRect(it, dept));
  // подписи аппаратов участвуют в проверке и в расстановке
  const texts = [];
  for (const e of dept.equipment || []) {
    if (e.kind === 'note' || e.kind === 'anchor') continue;
    for (const t of eqTexts(e, dept)) texts.push(t);
  }
  return { eq, instr, texts };
}

function problems(dept) {
  const { eq, instr, texts } = collect(dept);
  const all = eq.concat(instr).concat(texts);
  const out = [];
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (all[i].owner && all[i].owner === all[j].owner) continue;   // свой тег/подпись
      const s = overlap(all[i], all[j]);
      if (s > 0) out.push({ a: all[i], b: all[j], s });
    }
  }
  return { all, out };
}

/** Свободна ли точка: не пересекается с уже занятыми прямоугольниками */
function free(x, y, w, h, taken) {
  const r = { x, y, w, h };
  return !taken.some((t) => overlap(r, t) > 0);
}

/** Ищем ближайшее свободное место вокруг прежнего положения */
function place(it, taken, bounds) {
  const { w, h } = instrRect({ ...it, x: 0, y: 0 }, DEPT_NOW);
  const cx = it.x, cy = it.y;
  for (let ring = 0; ring <= 60; ring++) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const x = cx + dx * GRID, y = cy + dy * GRID;
        if (x < 8 || y < 8 || x + w > bounds.w - 8 || y + h > bounds.h - 8) continue;
        if (free(x, y, w, h, taken)) return { x, y };
      }
    }
  }
  return { x: cx, y: cy };
}

let DEPT_NOW = null;
function run(fix) {
  let total = 0;
  for (const f of FILES) {
    const p = path.join(ROOT, 'scheme', f);
    const dept = JSON.parse(fs.readFileSync(p, 'utf8'));
    DEPT_NOW = dept;
    let { all, out } = problems(dept);

    if (out.length && fix) {
      // аппараты и подписи неподвижны, двигаем только приборы
      const taken = (dept.equipment || []).map(eqRect);
      for (const t of collect(dept).texts) taken.push(t);
      for (const it of dept.instr || []) {
        if (it.pair) continue;
        const pos = place(it, taken, { w: dept.width, h: dept.height });
        it.x = Math.round(pos.x / GRID) * GRID;
        it.y = Math.round(pos.y / GRID) * GRID;
        taken.push(instrRect(it, dept));
      }
      fs.writeFileSync(p, JSON.stringify(dept, null, 1) + '\n', 'utf8');
      ({ all, out } = problems(dept));
      console.log('  ' + f + ': расставлено заново');
    }

    console.log(f + ': элементов ' + all.length + ', наложений ' + out.length);
    out.slice(0, 12).forEach((o) =>
      console.log('   ' + o.a.kind + ' ' + o.a.tag + ' × ' + o.b.kind + ' ' + o.b.tag + ' — ' + Math.round(o.s) + ' px²'));
    total += out.length;
  }
  return total;
}

const fix = process.argv.includes('--fix');
const total = run(fix);
if (total === 0) {
  console.log('\nНаложений нет.');
} else {
  console.log('\nВсего наложений: ' + total + (fix ? '' : ' (запустите с --fix)'));
  process.exitCode = 1;
}
