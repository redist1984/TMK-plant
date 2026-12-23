'use strict';
// IIFE: файл подключается как обычный <script>, модуль Node тоже работает.
(function () {
// Тип привода клапана: из спеки (type) или по букве тега (ISA): TV/PV/LV/FV/AV/HV — регулирующий,
// HSV/CSV/XV/SDV — отсечной. Нет ни того ни другого — без привода.
function valveType(v) {
  if (v.type) return v.type;
  const t = String(v.tag || '');
  if (/^(TV|PV|LV|FV|AV|HV)-/.test(t)) return 'ctl';
  if (/^(HSV|CSV|XV|SDV|UV)-/.test(t)) return 'sov';
  return null;
}
/*
 * Отрисовщик технологических схем.
 *
 * Схема описывается данными (scheme/dept-*.json), а не картинкой:
 *   equipment — аппараты, насосы, клапаны (координаты в единицах viewBox)
 *   pipes     — потоки: ломаная + среда + необязательное значение
 *   instr     — приборы: тег, координаты, ключ значения
 *
 * Два режима отрисовки:
 *   'flow' — как «Схема потоков»: крупные блоки, подписи, расходы на линиях
 *   'pid'  — ближе к щиту: символы (насос с двигателем, задвижка), все приборы,
 *            положение клапанов, уровни в аппаратах
 */

const NS = 'http://www.w3.org/2000/svg';

/* Цвета сред — одни и те же во всех схемах и в «Схеме потоков» (flow.html):
   опознавательная окраска трубопроводов по ГОСТ 14202. Значения — CSS-переменные
   --s-*, заданные в странице (светлая и тёмная тема), поэтому задаются через style. */
const COLORS = {
  solid: 'var(--s-solid)', sulfur: 'var(--s-sulfur)', air: 'var(--s-air)', gas: 'var(--s-gas)',
  acid: 'var(--s-acid)', water: 'var(--s-water)', condensate: 'var(--s-water)',
  steam: 'var(--s-steam)', steamlp: 'var(--s-steamlp)', alkali: 'var(--s-alkali)',
  oil: 'var(--s-sulfur)', shaft: 'var(--s-solid)',
};
/** Среда схемы → группа потоков для фильтра (как чипы «Потоки» в flow.html) */
const MEDIUM_GROUP = { condensate: 'water', oil: 'sulfur', shaft: 'solid' };

/** Разбить подпись на строки, чтобы она поместилась в ширину w (символ ≈ cw) */
function wrapLabel(str, w, cw, maxLines) {
  const words = String(str).split(/\s+/);
  const per = Math.max(4, Math.floor(w / cw));
  const lines = [];
  let cur = '';
  for (const wd of words) {
    if (!cur) cur = wd;
    else if ((cur + ' ' + wd).length <= per) cur += ' ' + wd;
    else { lines.push(cur); cur = wd; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const head = lines.slice(0, maxLines - 1);
    head.push(lines.slice(maxLines - 1).join(' '));
    return head;
  }
  return lines;
}

/** Заголовок отделения «КОД  Название», как полоса рамки в «Схеме потоков» */
const SECTION_NOTE = /^(\d{3}(?:\.\d+)?) · (.+)$/;

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) {
    if (attrs[k] != null) e.setAttribute(k, attrs[k]);
  }
  if (parent) parent.appendChild(e);
  return e;
}

/** Перевод надписей (opts.tr): данные отделения остаются русскими, переводится только показ */
let TR = (s) => s;

function text(parent, x, y, str, cls, anchor) {
  const t = el('text', { x, y, class: cls, 'text-anchor': anchor || 'start' }, parent);
  t.textContent = TR(str);
  return t;
}

/** Значение с единицей: 20,5 т/ч */
/**
 * Ставит подпись механизма с той стороны, где есть место.
 * Кандидаты: справа, слева, сверху, снизу. Проверяем, не налезает ли
 * будущая подпись на другой аппарат или на уже поставленную подпись.
 * Так теги перестают липнуть друг к другу без ручной расстановки.
 */
function placeTag(parent, eq, str, cls, occupied, placed) {
  const w = str.length * 6.4, h = 12;
  const cx = eq.x + (eq.w || 30) / 2, cy = eq.y + (eq.h || 30) / 2;
  const W = eq.w || 30, H = eq.h || 30;
  const cands = [
    { x: eq.x + W + 5, y: cy - h / 2, anchor: 'start' },
    { x: eq.x - 5 - w, y: cy - h / 2, anchor: 'start' },
    { x: cx - w / 2, y: eq.y - h - 4, anchor: 'start' },
    { x: cx - w / 2, y: eq.y + H + 4, anchor: 'start' },
  ];
  // сторона подписи задана в данных (tagSide: r | l | t | b) — она первая
  if (eq.tagSide) { const i = 'rltb'.indexOf(eq.tagSide); if (i > 0) cands.unshift(cands.splice(i, 1)[0]); }
  const clash = (r) => {
    for (const o of occupied) {
      if (o.tag === eq.tag) continue;
      if (r.x < o.x + (o.w || 0) && r.x + r.w > o.x && r.y < o.y + (o.h || 0) && r.y + r.h > o.y) return true;
    }
    for (const o of placed) {
      if (r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y) return true;
    }
    return false;
  };
  let best = null;
  for (const c of cands) {
    const r = { x: c.x, y: c.y, w, h };
    if (!clash(r)) { best = c; break; }
  }
  // нет свободной стороны — подпись не рисуем: тег виден в панели при клике
  if (!best) return null;
  placed.push({ x: best.x, y: best.y, w, h });
  return text(parent, best.x, best.y + h - 2, str, cls, 'start');
}

/**
 * Точка на полилинии по доле длины — куда «прицепить» прибор.
 */
function pointOnPath(points, at) {
  if (!points || points.length < 2) return null;
  let total = 0;
  const segs = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ a, b, len, from: total });
    total += len;
  }
  if (!total) return points[0];
  const want = total * Math.max(0, Math.min(1, at == null ? 0.5 : at));
  let seg = segs[segs.length - 1];
  for (const sg of segs) if (want >= sg.from && want <= sg.from + sg.len) { seg = sg; break; }
  const k = seg.len ? (want - seg.from) / seg.len : 0;
  return [seg.a[0] + (seg.b[0] - seg.a[0]) * k, seg.a[1] + (seg.b[1] - seg.a[1]) * k];
}

/**
 * Место для поля прибора у точки привязки: справа, слева, сверху, снизу.
 * Занятые места проверяются, чтобы поля не налипали друг на друга.
 */
function placeNear(ax, ay, w, h, taken) {
  const gap = 12;
  const cands = [
    { x: ax + gap, y: ay - h / 2, side: 'right' },
    { x: ax - gap - w, y: ay - h / 2, side: 'left' },
    { x: ax - w / 2, y: ay - gap - h, side: 'above' },
    { x: ax - w / 2, y: ay + gap, side: 'below' },
  ];
  // ищем место дальше от точки привязки, если рядом всё занято
  for (let k = 1; k <= 16; k++) {
    for (const c of cands) {
      const dx = c.side === 'right' ? k * 14 : c.side === 'left' ? -k * 14 : 0;
      const dy = c.side === 'above' ? -k * 14 : c.side === 'below' ? k * 14 : 0;
      const r = { x: c.x + dx, y: c.y + dy, w, h };
      let bad = false;
      for (const o of taken) {
        if (r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y) { bad = true; break; }
      }
      if (!bad) return { x: r.x, y: r.y, side: c.side, anchor: [ax, ay] };
    }
  }
  return { x: cands[0].x, y: cands[0].y, side: 'right', anchor: [ax, ay] };
}

/**
 * Тело аппарата. Без поля shape рисуется прямоугольник, как раньше; с shape —
 * условный знак по ГОСТ 21.205 в упрощённом виде: башня с насадкой, кожухотрубный
 * теплообменник, конвертер со слоями катализатора, печь, барабан, дымовая труба,
 * воздуходувка, воздушный фильтр. Знак только рисует корпус: теги, подписи,
 * колонки уровня остаются на прежних местах, поэтому проверки раскладки те же.
 */
function zigzag(x1, x2, y1, y2, step) {
  const pts = [];
  let up = false;
  for (let x = x1; x <= x2 + 0.1; x += step) { pts.push(x + ',' + (up ? y1 : y2)); up = !up; }
  return pts.join(' ');
}
function drawBody(g, eq, base) {
  const x = eq.x, y = eq.y, w = eq.w, h = eq.h, cx = x + w / 2, cy = y + h / 2;
  const cls = base === 'filter' ? 'filterbody' : 'vesselbody';
  const sh = eq.shape;
  if (sh === 'tower') {
    el('rect', { x, y, width: w, height: h, rx: Math.min(w / 2.4, 18), class: cls }, g);
    const top = y + h * 0.3, bot = y + h * 0.78;
    el('polyline', { points: zigzag(x + 6, x + w - 6, top, top + 9, 9), class: 'deco' }, g);
    el('polyline', { points: zigzag(x + 6, x + w - 6, top + 14, top + 23, 9), class: 'deco' }, g);
    el('polyline', { points: zigzag(x + 6, x + w - 6, bot - 23, bot - 14, 9), class: 'deco' }, g);
    el('polyline', { points: zigzag(x + 6, x + w - 6, bot - 9, bot, 9), class: 'deco' }, g);
    el('line', { x1: x + 8, y1: y + h * 0.2, x2: x + w - 8, y2: y + h * 0.2, class: 'deco spray' }, g);   // оросительный коллектор
    for (let tx = x + 18; tx < x + w - 10; tx += 16) el('line', { x1: tx, y1: y + h * 0.2, x2: tx, y2: y + h * 0.2 + 7, class: 'deco' }, g);
    el('line', { x1: x + 6, y1: y + h * 0.1, x2: x + w - 6, y2: y + h * 0.1, class: 'deco dash' }, g);       // туманоуловитель
    return;
  }
  if (sh === 'hx') {
    el('rect', { x, y, width: w, height: h, rx: 8, class: cls }, g);
    for (const f of [0.3, 0.5, 0.7]) el('line', { x1: x + 14, y1: y + h * f, x2: x + w - 14, y2: y + h * f, class: 'deco' }, g);
    el('line', { x1: x + 12, y1: y + 6, x2: x + 12, y2: y + h - 6, class: 'deco' }, g);
    el('line', { x1: x + w - 12, y1: y + 6, x2: x + w - 12, y2: y + h - 6, class: 'deco' }, g);
    return;
  }
  if (sh === 'converter') {
    el('rect', { x, y, width: w, height: h, rx: 10, class: cls }, g);
    // bedY — свои доли высоты для верха слоёв: у конвертера «3+1» между 3-м и 4-м
    // слоями газ уходит на промежуточную абсорбцию, и на схеме там шире промежуток
    const ys = Array.isArray(eq.bedY) ? eq.bedY : null;
    const n = ys ? ys.length : (eq.beds || 4);
    for (let i = 0; i < n; i++) {
      const by = y + h * (ys ? ys[i] : 0.12 + i * (0.8 / n));
      const bh = ys ? h * 0.09 : Math.max(10, h * 0.5 / n);
      el('rect', { x: x + 6, y: by, width: w - 12, height: bh, class: 'deco bed' }, g);
      el('polyline', { points: zigzag(x + 8, x + w - 8, by + 2, by + bh - 2, 8), class: 'deco' }, g);
      // bedNo — номера слоёв сверху вниз, если они идут не по порядку (P&ID 3147-5G112-04: 4-й слой вверху)
      const no = Array.isArray(eq.bedNo) ? eq.bedNo[i] : i + 1;
      text(g, x + w - 8, by - 3, ['I', 'II', 'III', 'IV', 'V'][no - 1] || String(no), 'deco-num', 'end');
    }
    return;
  }
  if (sh === 'furnace') {
    el('rect', { x, y, width: w, height: h, rx: Math.min(18, h / 3), class: cls }, g);
    for (let bx = x + 26; bx < x + w - 8; bx += 14) el('line', { x1: bx, y1: y + 8, x2: bx, y2: y + h - 8, class: 'deco brick' }, g);
    el('path', { d: 'M' + (x + 4) + ' ' + (cy - 16) + ' L' + (x + 34) + ' ' + cy + ' L' + (x + 4) + ' ' + (cy + 16) + ' Z', class: 'deco flame' }, g);
    return;
  }
  if (sh === 'drum') {
    el('rect', { x, y, width: w, height: h, rx: Math.min(h / 2, 26), class: cls }, g);
    const wl = y + h * 0.55;
    el('path', { d: 'M' + (x + 14) + ' ' + wl + ' q8 -5 16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0 t16 0', class: 'deco water', 'clip-path': null }, g);
    return;
  }
  if (sh === 'stack') {
    el('path', { d: 'M' + (x + 6) + ' ' + y + ' L' + (x + w - 6) + ' ' + y + ' L' + (x + w) + ' ' + (y + h) + ' L' + x + ' ' + (y + h) + ' Z', class: cls }, g);
    el('line', { x1: x + 4, y1: y + 10, x2: x + w - 4, y2: y + 10, class: 'deco' }, g);
    return;
  }
  if (sh === 'blower') {
    const r = Math.min(w, h) / 2;
    el('circle', { cx, cy, r, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      el('path', { d: 'M' + cx + ' ' + cy + ' Q' + (cx + Math.cos(a) * r * 0.9 - Math.sin(a) * r * 0.5) + ' ' + (cy + Math.sin(a) * r * 0.9 + Math.cos(a) * r * 0.5) + ' ' + (cx + Math.cos(a + 0.9) * r * 0.82) + ' ' + (cy + Math.sin(a + 0.9) * r * 0.82), class: 'deco' }, g);
    }
    return;
  }
  if (sh === 'bagfilter') {
    el('rect', { x, y, width: w, height: h, rx: 6, class: cls }, g);
    el('polyline', { points: zigzag(x + 8, x + w - 8, y + h * 0.25, y + h * 0.75, 10), class: 'deco' }, g);
    return;
  }
  // без shape — как раньше
  if (base === 'filter') el('rect', { x, y, width: w, height: h, rx: h / 2, class: 'filterbody' }, g);
  else el('rect', { x, y, width: w, height: h, rx: 4, class: 'vesselbody' }, g);
}

/**
 * Номер линии по P&ID («SL-11108-150/200») — у середины самого длинного прямого
 * участка: над горизонтальным, слева вдоль вертикального. Возвращает точку,
 * поворот и прямоугольник подписи (его учитывает раскладка приборов).
 */
function lineLabel(p) {
  const pts = p.points;
  if (!p.line || !pts || pts.length < 2) return null;
  let best = null;
  // участок и место на нём выбирает раскладка (lineSeg, lineAt); иначе — самый длинный участок
  if (p.lineSeg != null && pts[p.lineSeg + 1]) best = { a: pts[p.lineSeg], b: pts[p.lineSeg + 1] };
  for (let i = 1; !best || i < pts.length; i++) {
    if (p.lineSeg != null) break;
    const a = pts[i - 1], b = pts[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!best || len > best.len) best = { a, b, len };
  }
  const k = p.lineAt == null ? 0.5 : p.lineAt;
  const mx = best.a[0] + (best.b[0] - best.a[0]) * k, my = best.a[1] + (best.b[1] - best.a[1]) * k;
  const w = String(p.line).length * 5.6, h = 11;
  if (best.a[0] === best.b[0]) return { x: mx - 5, y: my, rot: -90, bx: mx - 5 - h, by: my - w / 2, bw: h, bh: w };
  return { x: mx, y: my - 5, rot: 0, bx: mx - w / 2, by: my - 5 - h, bw: w, bh: h };
}

/**
 * Контур линии с «перемычками»: где вертикальный участок пересекает горизонтальный
 * участок другой линии, рисуется дужка — линии не соединены (как на P&ID).
 * hs — горизонтальные участки всех линий: {y, a, b, id}.
 */
function jumpPath(points, id, hs) {
  let d = 'M' + points[0][0] + ' ' + points[0][1];
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1], p1 = points[i];
    if (p0[0] === p1[0] && p0[1] !== p1[1]) {
      const x = p0[0], dir = p1[1] > p0[1] ? 1 : -1;
      const lo = Math.min(p0[1], p1[1]) + 7, hi = Math.max(p0[1], p1[1]) - 7;
      const ys = [];
      for (const h of hs) if (h.id !== id && h.y > lo && h.y < hi && x > h.a + 5 && x < h.b - 5 && ys.indexOf(h.y) < 0) ys.push(h.y);
      ys.sort((a, b) => dir * (a - b));
      let last = null;
      for (const y of ys) {
        if (last != null && Math.abs(y - last) < 12) continue;   // вплотную идущие линии — одна дужка
        d += ' L' + x + ' ' + (y - dir * 5) + ' A5 5 0 0 ' + (dir > 0 ? 1 : 0) + ' ' + x + ' ' + (y + dir * 5);
        last = y;
      }
    }
    d += ' L' + p1[0] + ' ' + p1[1];
  }
  return d;
}

/* Карточка прибора: строка 18 px (тег и значение), со шкалой нормы — 27 px.
   Ширина считается по тегу и единице, а не по текущему числу: раскладка
   (tools/scheme-redraw.js) ставит карточки заранее тем же расчётом. */
const CARD_ROW = 18, CARD_ROW_N = 27;
function cardSize(list, normOf) {
  let w = 104, h = 2;
  for (const it of list) {
    const unitLen = String(it.mode === 'state' ? '%' : it.unit || '').length;
    w = Math.max(w, String(it.tag).length * 6.3 + (7 + unitLen + 2) * 6.9 + 16);
    const nm = it.mode === 'state' || !normOf ? null : normOf(it.tag, it.unit);
    h += nm ? CARD_ROW_N : CARD_ROW;
  }
  if (list[0] && list[0].sp != null) h += 15;
  return { w: Math.round(w), h };
}

function fmtVal(v, unit) {
  if (v == null || !isFinite(v)) return '—';
  // pH показываем с двумя знаками: 7,02 и 3,12 — это разные состояния;
  // давление в МПа меньше 1 — тоже с двумя (пар НД 0,25 МПа, а не «0,3»)
  const k = unit === 'pH' || (unit === 'МПа' && Math.abs(v) < 1) ? 100 : 10;
  const s = (Math.round(v * k) / k).toString().replace('.', ',');
  return unit ? s + ' ' + unit : s;
}

/**
 * @param {SVGElement} svg
 * @param {object} dept данные отделения
 * @param {string} variant 'flow' | 'pid'
 * @param {function} valueOf (key) => {v, unit, bad}
 */
function render(svg, dept, variant, valueOf, alarmUnits, opts) {
  TR = (opts && opts.tr) || ((s) => s);
  svg.innerHTML = '';
  svg.setAttribute('viewBox', '0 0 ' + dept.width + ' ' + dept.height);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  // рамка отделения (или отделений на сводной схеме) — как в «Схеме потоков»
  const gFrames = el('g', { class: 'frames' }, svg);
  const frames = dept.frames && dept.frames.length ? dept.frames
    : [{ code: dept.id, title: dept.title, x: 8, y: 8, w: dept.width - 16, h: dept.height - 16 }];
  for (const f of frames) {
    const gf = el('g', { class: 'frame', 'data-dept': f.code }, gFrames);
    el('rect', { x: f.x, y: f.y, width: f.w, height: f.h, rx: 6, class: 'frame-box' }, gf);
    el('rect', { x: f.x + 1, y: f.y + 1, width: f.w - 2, height: 26, rx: 5, class: 'frame-strip' }, gf);
    // у единственной рамки слева сверху стоит кнопка полного экрана — заголовок правее неё
    const t = el('text', { x: f.x + (dept.frames && dept.frames.length ? 12 : 52), y: f.y + 19, class: 'frame-title' }, gf);
    const c = el('tspan', { class: 'frame-code' }, t);
    c.textContent = (f.code === 'all' ? '' : f.code + '  ');
    el('tspan', {}, t).textContent = TR(f.title || '');
  }
  const frameCodes = new Set(frames.map((f) => String(f.code)));
  // подпись-заголовок участка: «121 · Склад серы» — как полоса рамки; заголовок,
  // повторяющий рамку отделения, не рисуем
  function noteText(g, eq) {
    const m = SECTION_NOTE.exec(eq.tag);
    if (!m) { text(g, eq.x, eq.y, eq.tag, variant === 'pid' || dept.hybrid ? 'tag' : 'blklbl'); return; }
    if (frameCodes.has(m[1]) && !(dept.frames && dept.frames.length) && frames.length === 1
        && (dept.equipment || []).filter((e) => e.kind === 'note' && SECTION_NOTE.test(e.tag)).length === 1) return;
    if (dept.frames && dept.frames.length) return;    // на сводной схеме заголовки — в рамках
    const t = el('text', { x: eq.x, y: eq.y, class: 'sect-title' }, g);
    el('tspan', { class: 'frame-code' }, t).textContent = m[1] + '  ';
    el('tspan', {}, t).textContent = TR(m[2]);
  }

  const gPipes = el('g', { class: 'pipes' }, svg);
  const gEq = el('g', { class: 'eq' }, svg);
  const gInstr = el('g', { class: 'instr' }, svg);

  // занятые места: аппараты и уже поставленные подписи
  const occupied = (dept.equipment || []).filter((e) => e.kind !== 'note')
    .map((e) => ({ tag: e.tag, x: e.x, y: e.y, w: e.w || 60, h: e.h || 40 }));
  const placed = [];

  // гибридный вид (выбор владельца 16.11.2026, отд. 111): «Схема потоков» и «P&ID» — один
  // рисунок по P&ID, разница только в слоях (приборы, номера линий)
  const sym = variant === 'pid' || !!dept.hybrid;
  const eqByTag = {};
  for (const e of dept.equipment || []) eqByTag[e.tag] = e;
  // слой «вспомогательные линии» выключен — линии не рисуются вовсе, и перемычек над ними нет
  const noAux = !!(dept.hybrid && opts && opts.layers && opts.layers.aux === false);
  const skipPipe = (p) => (variant === 'flow' && p.onlyPid) || (noAux && p.aux);
  // горизонтальные участки всех линий — для перемычек на пересечениях
  const hsegs = [];
  if (dept.jumps) {
    (dept.pipes || []).forEach((p, id) => {
      if (skipPipe(p)) return;
      for (let i = 1; i < p.points.length; i++) {
        const a = p.points[i - 1], b = p.points[i];
        if (a[1] === b[1] && a[0] !== b[0]) hsegs.push({ y: a[1], a: Math.min(a[0], b[0]), b: Math.max(a[0], b[0]), id });
      }
    });
  }
  // фаза анимации потока: схема перерисовывается 4 раза в секунду, штрихи не должны «прыгать»
  const phase = (typeof performance !== 'undefined' ? performance.now() : 0) / 1000 % 1.2;

  // --- потоки
  (dept.pipes || []).forEach((p, pipeId) => {
    // вспомогательные линии (вода холодильников, обводы) — только в режиме P&ID
    if (skipPipe(p)) return;
    const color = COLORS[p.medium] || 'var(--s-solid)';
    const gp = el('g', { class: 'pipe' + (p.aux ? ' aux' : ''), 'data-medium': MEDIUM_GROUP[p.medium] || p.medium || '' }, gPipes);
    const shape = dept.jumps
      ? { tag: 'path', geo: { d: jumpPath(p.points, pipeId, hsegs) } }
      : { tag: 'polyline', geo: { points: p.points.map((q) => q.join(',')).join(' ') } };
    const jacket = p.jacket && sym;
    el(shape.tag, Object.assign({
      fill: 'none', style: 'stroke:' + color, 'stroke-width': jacket ? 5 : variant === 'pid' ? 3 : 4,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      'stroke-dasharray': p.dashed ? '7 5' : null,
      opacity: p.dim ? 0.45 : 1,
    }, shape.geo), gp);
    // обогреваемая линия (паровая рубашка, класс DJ1 на P&ID) — двойная
    if (jacket) el(shape.tag, Object.assign({ fill: 'none', class: 'jacket-in', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }, shape.geo), gp);
    // движение среды: бегущие штрихи, пока работает насос линии (by); линии, закрытые
    // в нормальном режиме (idle), стоят
    if (dept.hybrid && !p.idle) {
      const drv = p.by ? eqByTag[p.by] : null;
      if (!drv || drv.running !== false) {
        el(shape.tag, Object.assign({ fill: 'none', class: 'flowdash', style: 'animation-delay:-' + phase.toFixed(3) + 's' }, shape.geo), gp);
      }
    }
    if (dept.hybrid && p.line && !p.lineHidden) {
      const ll = lineLabel(p);
      const t = el('text', { x: ll.x, y: ll.y, class: 'lineno', 'text-anchor': 'middle', transform: ll.rot ? 'rotate(' + ll.rot + ' ' + ll.x + ' ' + ll.y + ')' : null }, gp);
      t.textContent = p.line;
    }
    // аппарат на линии (насос, клапан-позиция): подпись у начала потока
    if (p.label) {
      const st = pointOnPath(p.points, 0.18);
      el('text', {
        x: st[0] + 4, y: st[1] - 10, class: 'pipetag',
        'font-size': 10.5, style: 'fill:var(--ink3);font-family:var(--mono)',
      }, gp).textContent = TR(p.label);
    }

    // значение потока на линии: показываем в середине, со своей единицей
    if (p.value) {
      const mid = pointOnPath(p.points, 0.5);
      const vv = valueOf(p.value);
      const txt = fmtVal(vv && vv.v, p.unit || '');
      el('text', {
        x: mid[0] + 6, y: mid[1] - 8, class: 'pipeval',
        'font-size': 11, style: 'fill:' + color + ';font-family:var(--mono)',
      }, gp).textContent = TR(txt);
    }

    // клапаны на линии: символ ставится в точке `at` вдоль потока
    for (const v of p.valves || []) {
      const at = v.at != null ? v.at : 0.5;
      const segs = [];
      let lenAll = 0;
      for (let i = 1; i < p.points.length; i++) {
        const a0 = p.points[i - 1], b0 = p.points[i];
        const len = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]);
        segs.push({ a0, b0, len, from: lenAll });
        lenAll += len;
      }
      const want = lenAll * at;
      let seg = segs[segs.length - 1];
      for (const sg of segs) if (want >= sg.from && want <= sg.from + sg.len) { seg = sg; break; }
      const k = seg.len ? (want - seg.from) / seg.len : 0;
      const vx = seg.a0[0] + (seg.b0[0] - seg.a0[0]) * k;
      const vy = seg.a0[1] + (seg.b0[1] - seg.a0[1]) * k;
      // клапан без тега (на P&ID позиция без номера, в DCS нет) — положения нет, символ нейтральный
      const running = v.tag ? valueOf('pos:' + v.tag) : null;
      const pos = running && running.v != null ? running.v : (v.tag ? 100 : null);
      const cls = pos == null ? 'notag' : pos >= 99 ? 'open' : pos <= 1 ? 'closed' : 'mid';
      const gv = el('g', { class: 'unit inline-valve', 'data-tag': v.tag || '', 'data-kind': 'valve' }, gp);
      const r = 11;
      const vHor = seg.a0[1] === seg.b0[1];
      // символ поперёк линии: на вертикальной трубе «бабочка» повёрнута
      const bow = vHor
        ? 'M' + (vx - r) + ' ' + (vy - r * 0.7) + ' L' + (vx + r) + ' ' + (vy + r * 0.7) + ' L' + (vx + r) + ' ' + (vy - r * 0.7) + ' L' + (vx - r) + ' ' + (vy + r * 0.7) + ' Z'
        : 'M' + (vx - r) + ' ' + (vy - r) + ' L' + (vx + r) + ' ' + (vy + r) + ' L' + (vx + r) + ' ' + (vy - r) + ' L' + (vx - r) + ' ' + (vy + r) + ' Z';
      el('path', { d: dept.hybrid ? bow : 'M' + (vx - r) + ' ' + (vy - r) + ' L' + (vx + r) + ' ' + (vy + r)
          + ' L' + (vx + r) + ' ' + (vy - r) + ' L' + (vx - r) + ' ' + (vy + r) + ' Z', class: 'valvebody ' + cls }, gv);
      // привод по P&ID: регулирующий — мембрана (купол), отсечной — прямоугольник, электропривод — «M», ручной — маховик
      const vt = valveType(v);
      if (dept.hybrid && vt) {
        const ax = vHor ? vx : vx - r - 9, ay = vHor ? vy - r - 9 : vy;          // привод сверху (гориз.) или слева (верт.)
        el('line', { x1: vx, y1: vy, x2: ax, y2: ay, class: 'vstem' }, gv);
        if (vt === 'ctl') {
          el('path', { d: vHor ? 'M' + (ax - 8) + ' ' + ay + ' A8 8 0 0 1 ' + (ax + 8) + ' ' + ay + ' Z'
            : 'M' + ax + ' ' + (ay + 8) + ' A8 8 0 0 1 ' + ax + ' ' + (ay - 8) + ' Z', class: 'vact' }, gv);
        } else if (vt === 'sov') {
          el('rect', { x: ax - 6, y: ay - 6, width: 12, height: 12, class: 'vact' }, gv);
        } else if (vt === 'mov') {
          el('circle', { cx: ax, cy: ay, r: 6.5, class: 'vact' }, gv);
          text(gv, ax, ay + 3.5, 'M', 'vactm', 'middle');
        } else if (vt === 'man') {
          el('line', { x1: ax - 6, y1: ay, x2: ax + 6, y2: ay, class: 'vstem' }, gv);
        }
        occupied.push({ x: Math.min(vx, ax) - 9, y: Math.min(vy, ay) - 9, w: Math.abs(ax - vx) + 18, h: Math.abs(ay - vy) + 18 });
      }
      // гибридная схема: у клапана на горизонтальной линии тег под символом, а не на самой линии
      if (v.tag) placeTag(gv, { tag: v.tag, x: vx - r, y: vy - r, w: 2 * r, h: 2 * r, tagSide: dept.hybrid && vHor ? 'b' : undefined }, v.tag, 'tagmini', occupied, placed);
      if (v.name) el('title', {}, gv).textContent = TR(v.name);
    }

    // стрелка направления
    const a = p.points[p.points.length - 2], b = p.points[p.points.length - 1];
    if (p.tee && b) {
      el('circle', { cx: b[0], cy: b[1], r: 4, style: 'fill:' + color }, gp);     // врезка в другую линию
    } else if (a && b && (a[0] !== b[0] || a[1] !== b[1])) {
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const s0 = 9;
      const ax = b[0] - Math.cos(ang) * 2, ay = b[1] - Math.sin(ang) * 2;
      el('path', {
        d: 'M' + ax + ' ' + ay
          + ' L' + (ax - Math.cos(ang - 0.45) * s0) + ' ' + (ay - Math.sin(ang - 0.45) * s0)
          + ' L' + (ax - Math.cos(ang + 0.45) * s0) + ' ' + (ay - Math.sin(ang + 0.45) * s0) + ' Z',
        style: 'fill:' + color, opacity: p.dim ? 0.45 : 1,
      }, gp);
    }
    if (p.flow != null && variant === 'flow') {
      const mid = p.points[Math.floor(p.points.length / 2)];
      const r = valueOf(p.flow);
      const label = fmtVal(r.v, p.unit || '');
      const w = Math.max(56, label.length * 7.2);
      const box = el('g', {}, gInstr);
      el('rect', { x: mid[0] - w / 2, y: mid[1] - 20, width: w, height: 17, rx: 3, class: 'valbox' }, box);
      text(box, mid[0], mid[1] - 8, label, 'val', 'middle');
    }
  });

  // --- оборудование
  for (const eq of dept.equipment || []) {
    const kind = eq.kind || 'vessel';
    // невидимая точка привязки линий — не рисуем и не создаём группу
    if (kind === 'anchor') continue;
    // подпись к линии, которая есть только на P&ID (выпар, слив), в «Потоке» не нужна
    if (variant === 'flow' && eq.onlyPid) continue;
    // аппарат в аварии — класс alarm (красная пульсация на схеме)
    const inAlarm = alarmUnits && eq.tag && alarmUnits.indexOf(eq.tag) >= 0;
    const g = el('g', {
      class: 'unit' + (eq.running === false ? ' stopped' : '') + (inAlarm ? ' alarm' : ''),
      'data-tag': eq.tag,
      'data-kind': kind,
    }, gEq);

    if (sym) {
      // символы как на щите
      if (kind === 'pump' && eq.sub && eqByTag[eq.sub]) {
        // погружной насос (P&ID: двигатель на крышке бака, корпус у дна): вал в бак и корпус
        const host = eqByTag[eq.sub];
        const cx = eq.x + eq.w / 2, cy = eq.y + eq.h / 2, bot = host.y + host.h - 26;   // нижние 22 px корпуса — под название аппарата
        el('line', { x1: cx, y1: eq.y + eq.h, x2: cx, y2: bot - 12, class: 'shaft' }, g);
        el('rect', { x: cx - 8, y: bot - 12, width: 16, height: 12, rx: 2, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
        el('circle', { cx, cy, r: Math.min(eq.w, eq.h) / 2, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
        text(g, cx, cy + 5, 'M', 'sym', 'middle');
        // тег — внутри бака у вала: над крышкой место занято трубами
        text(g, eq.tag2 ? cx - 6 : cx + 6, host.y + (eq.tag2 ? 29 : 15), eq.tag, 'tag', eq.tag2 ? 'end' : 'start');
      } else if (kind === 'agitator' && eq.sub && eqByTag[eq.sub]) {
        const host = eqByTag[eq.sub];
        const cx = eq.x + eq.w / 2, cy = eq.y + eq.h / 2, bot = host.y + host.h - 42;
        el('rect', { x: eq.x, y: eq.y, width: eq.w, height: eq.h, rx: 3, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
        text(g, cx, cy + 5, 'M', 'sym', 'middle');
        el('line', { x1: cx, y1: eq.y + eq.h, x2: cx, y2: bot, class: 'shaft' }, g);
        el('path', { d: 'M' + (cx - 16) + ' ' + (bot - 5) + ' L' + (cx + 16) + ' ' + (bot + 5) + ' M' + (cx - 16) + ' ' + (bot + 5) + ' L' + (cx + 16) + ' ' + (bot - 5), class: 'shaft' }, g);
        text(g, eq.tag2 ? cx - 6 : cx + 6, host.y + (eq.tag2 ? 29 : 15), eq.tag, 'tag', eq.tag2 ? 'end' : 'start');
      } else if (kind === 'pump') {
        const cx = eq.x + eq.w / 2, cy = eq.y + eq.h / 2;
        el('circle', { cx, cy, r: Math.min(eq.w, eq.h) / 2, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
        text(g, cx, cy + 5, 'M', 'sym', 'middle');
        placeTag(g, eq, eq.tag, 'tag', occupied, placed);
      } else if (kind === 'agitator') {
        const cx = eq.x + eq.w / 2, cy = eq.y + eq.h / 2;
        el('rect', { x: eq.x, y: eq.y, width: eq.w, height: eq.h, rx: 3, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
        text(g, cx, cy + 5, 'M', 'sym', 'middle');
        el('line', { x1: cx, y1: cy + 13, x2: cx, y2: cy + 22, class: 'shaft' }, g);
        placeTag(g, eq, eq.tag, 'tag', occupied, placed);
      } else if (kind === 'conveyor') {
        // наклонная лента с роликами и двигателями
        const x1 = eq.x, y1 = eq.y, x2 = eq.x + eq.w, y2 = eq.y + eq.h;
        el('line', { x1, y1, x2, y2, class: 'belt' + (eq.running === false ? '' : ' on') }, g);
        const n = 10;
        for (let i = 0; i <= n; i++) {
          const t = i / n;
          el('circle', { cx: x1 + (x2 - x1) * t, cy: y1 + (y2 - y1) * t, r: 2.6, class: 'roller' }, g);
        }
        text(g, (x1 + x2) / 2, (y1 + y2) / 2 + 30, eq.tag, 'tag', 'middle');
        (eq.motors || []).forEach((m, i) => {
          const mx = x1 + (x2 - x1) * m.at;
          const my = y1 + (y2 - y1) * m.at;
          el('circle', { cx: mx, cy: my + 16, r: 9, class: 'pumpbody', 'data-run': m.run ? 1 : 0 }, g);
          text(g, mx, my + 20, 'M', 'sym', 'middle');
        });
      } else if (kind === 'note') {
        noteText(g, eq);
      } else if (kind === 'motor') {
        // отдельный двигатель (питатель, весы)
        const cx = eq.x + eq.w / 2, cy = eq.y + eq.h / 2;
        if (eq.shape === 'blower') drawBody(g, eq, 'vessel');
        else {
          el('rect', { x: eq.x, y: eq.y, width: eq.w, height: eq.h, rx: 4, class: 'pumpbody', 'data-run': eq.running ? 1 : 0 }, g);
          text(g, cx, cy + 4, 'M', 'sym', 'middle');
        }
        if (eq.tag) placeTag(g, eq, eq.tag, 'tag', occupied, placed);
      } else if (kind === 'valve') {
        const cx = eq.x + eq.w / 2, cy = eq.y + eq.h / 2, s = Math.min(eq.w, eq.h) / 2;
        const vpos = eq.pos == null ? 100 : eq.pos;
        const vcls = vpos >= 99 ? 'valvebody open' : vpos <= 1 ? 'valvebody closed' : 'valvebody mid';
        el('path', { d: 'M' + (cx - s) + ' ' + (cy - s) + ' L' + (cx + s) + ' ' + (cy + s)
          + ' L' + (cx + s) + ' ' + (cy - s) + ' L' + (cx - s) + ' ' + (cy + s) + ' Z', class: vcls }, g);
        text(g, cx, eq.y - 6, eq.tag, 'tag', 'middle');
        if (eq.pos != null) text(g, cx, eq.y + eq.h + 12, eq.pos + ' %', 'val', 'middle');
      } else if (kind === 'filter') {
        drawBody(g, eq, 'filter');
        text(g, eq.x + eq.w / 2, eq.y + eq.h / 2 + 5, eq.tag, 'lblc', 'middle');
        if (eq.label) {
          text(g, eq.x + eq.w / 2, eq.y + eq.h + 14, eq.label, 'lblc', 'middle');
          placed.push({ x: eq.x + eq.w / 2 - (eq.label.length * 7) / 2, y: eq.y + eq.h + 4, w: eq.label.length * 7, h: 12 });
        }
      } else {
        drawBody(g, eq, 'vessel');
        // уровень, если задан
        // колонка уровня внутри аппарата, значение — рядом с колонкой
        if (eq.level) {
          const r = valueOf('level:' + eq.level);
          const hi = r.hi || 2500;
          const pct = Math.max(0.03, Math.min(1, (r.v || 0) / hi));
          // у башни колонка начинается ниже верхней насадки: вверху туманоуловитель и ороситель
          const colW = 12, colX = eq.x + 8, colTop = eq.shape === 'tower' ? Math.round(eq.y + eq.h * 0.3 + 32) : eq.y + 24, colBot = eq.y + eq.h - 10;
          const colH = colBot - colTop;
          // колонка уровня только показывает значение (замечание владельца 16.11.2026):
          // по шкале уровень не задаётся; клик открывает панель аппарата
          const gl = el('g', {
            class: 'levelcol',
            'data-level': eq.level,
            'data-level-hi': hi,
            'data-col-top': colTop,
            'data-col-h': colH,
            'data-vessel': eq.tag,
          }, g);
          el('rect', { x: colX, y: colTop, width: colW, height: colH, class: 'colbg' }, gl);
          el('rect', { x: colX, y: colBot - colH * pct, width: colW, height: colH * pct, class: 'colfill' }, gl);
          el('rect', { x: colX, y: colTop, width: colW, height: colH, class: 'colframe' }, gl);
          // тег — у колонки, значение под ним; в низком аппарате (h < 90, барабаны 115 и 123) места нет —
          // там только колонка, а тег и число — в карточке прибора рядом
          if (eq.h >= 90) {
            text(gl, colX + colW + 6, colTop + 9, eq.level || '', 'coltag');
            text(gl, colX + colW + 6, colTop + 22, r.v == null ? '—' : String(Math.round(r.v)), 'colval');
          }
        }
        if (eq.tag) text(g, eq.x + 8, eq.y + 15, eq.tag, 'tagc');
        if (eq.label) {
          // название внутри аппарата, внизу; длинное — в две строки, чтобы не вылезало за корпус
          const inside = eq.w >= 90;
          // с колонкой уровня название сдвинуто вправо от неё; у высокой башни — до трёх строк
          const lx0 = inside && eq.level ? eq.x + 24 : eq.x + 5, lw0 = inside ? eq.x + eq.w - 5 - lx0 : 150;
          const lines = wrapLabel(TR(eq.label), lw0, 6.2, eq.shape === 'tower' && eq.h >= 200 ? 3 : 2);
          const ly0 = inside ? eq.y + eq.h - 10 - (lines.length - 1) * 12 : eq.y + eq.h + 14;
          const lcx = inside ? lx0 + lw0 / 2 : eq.x + eq.w / 2;
          lines.forEach((ln, i) => text(g, lcx, ly0 + i * 12, ln, 'lblc', 'middle'));
          const lw = Math.max(...lines.map((l) => l.length)) * 6.2;
          placed.push({ x: lcx - lw / 2, y: ly0 - 10, w: lw, h: 12 * lines.length });
        }
      }
    } else {
      // крупные блоки, как на «Схеме потоков»; заметка — просто надпись без рамки
      if (kind === 'note') {
        noteText(g, eq);
      } else {
        // блок как узел «Схемы потоков»: тег моноширинным, под ним название в 1–2 строки
        el('rect', { x: eq.x, y: eq.y, width: eq.w, height: eq.h, rx: 4, class: 'blockbody' }, g);
        const lines = eq.label ? wrapLabel(TR(eq.label), eq.w - 8, 6.2, eq.h >= 44 ? 2 : 1) : [];
        const cx = eq.x + eq.w / 2;
        const top = eq.y + eq.h / 2 - (lines.length * 13) / 2 + 4;
        if (eq.tag.length * 7.2 > eq.w - 4) {
          // малый аппарат (форсунка, насос): тег рядом, где есть место
          placeTag(g, eq, eq.tag, 'blktag', occupied, placed);   // название — в карточке по клику
        } else {
          text(g, cx, top, eq.tag, 'blktag', 'middle');
          lines.forEach((ln, i) => text(g, cx, top + 14 + i * 13, ln, 'blklbl', 'middle'));
        }
      }
    }
  }

  // --- приборы
  /* Оформление «A+C» (выбор владельца 10.11.2026): приборы — карточки у точки
     измерения. В строке тег и значение; под ним шкала нормы технологического
     режима (регламент, табл. 8.1), если норма есть: зелёная полоса — норма,
     метка — значение. Температура и давление в одной точке (тот же штуцер
     или линия) — одна карточка в две строки, как плашка T/P на мнемосхеме.
     Цвет только у отклонений: жёлтый — вне нормы регламента, красный — тревога
     по уставке DCS (r.bad); аппарат с отклонением подсвечивается рамкой. */
  const instrTaken = occupied.map((o) => ({ x: o.x - 4, y: o.y - 4, w: (o.w || 60) + 8, h: (o.h || 40) + 8 }))
    .concat(placed.map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h })));
  const unitRect = {};
  for (const e of dept.equipment || []) {
    if (e.kind === 'note') continue;
    unitRect[e.tag] = { x: e.x, y: e.y, w: e.w || 60, h: e.h || 40 };
  }
  const normOf = opts && typeof opts.norm === 'function' ? opts.norm : () => null;
  // число строк карточки и шкала нормы влияют на её высоту — так же считает раскладка

  // отбор приборов вида и подстановка плотной раскладки P&ID
  const items = [];
  for (let it of dept.instr || []) {
    if (variant === 'flow' && it.onlyPid) continue;
    // «Поток» показывает технологические величины на линиях и аппаратах; токи двигателей,
    // положения задвижек, уровни, обороты и таблицы магистралей — только «как на щите»
    if (variant === 'flow' && (!it.bind || it.mode === 'state' || /^(А|A|мм|об\/мин)$/.test(it.unit || ''))) continue;
    if (variant === 'pid' && it.pid) { it = Object.assign({}, it, it.pid); }
    items.push(it);
  }
  // пары «температура + давление» в одной точке: второй прибор помечен pair: <тег первого>
  // (пары находит раскладка tools/scheme-redraw.js), и он идёт второй строкой карточки
  const byTag = {};
  items.forEach((it) => { byTag[it.tag] = it; });
  const guests = {};
  for (const it of items) if (it.pair && byTag[it.pair]) (guests[it.pair] = guests[it.pair] || []).push(it);
  const cards = [];
  for (const it of items) {
    if (it.pair && byTag[it.pair]) continue;
    if (it.pair && !byTag[it.pair]) {
      // ведущего прибора в этом виде нет — карточка встаёт на его место
      let host = (dept.instr || []).find((h) => h.tag === it.pair);
      if (host && variant === 'pid' && host.pid) host = Object.assign({}, host, host.pid);
      cards.push([host ? Object.assign({}, it, { x: host.x, y: host.y, fixed: host.fixed, bind: host.bind || it.bind }) : it]);
      continue;
    }
    cards.push([it].concat(guests[it.tag] || []));
  }

  const devUnits = {};
  for (const grp of cards) {
    const rows = grp.map((it) => {
      const r = valueOf(it.value) || {};
      const label = (r.asm && r.v != null ? '≈ ' : '') + fmtVal(r.v, it.mode === 'state' ? '%' : it.unit);
      const nm = it.mode === 'state' ? null : normOf(it.tag, it.unit);
      let dev = 0;
      if (nm && nm.check && r.v != null && isFinite(r.v)) {
        const tol = 0.005;   // 0,5 % — округление чисел регламента (как в twin/reglament.js)
        if (r.v < nm.lo - Math.abs(nm.lo) * tol) dev = -1;
        else if (r.v > nm.hi + Math.abs(nm.hi) * tol) dev = 1;
      }
      return { it, r, label, nm, dev, bad: !!r.bad };
    });
    const { w, h: boxH } = cardSize(grp, normOf);
    const rowH = (q) => (q.nm ? CARD_ROW_N : CARD_ROW);
    const sp = grp[0].sp;

    // привязка к линии или аппарату: поле ставится рядом с точкой измерения
    const it0 = grp[0];
    let bx = it0.x, by = it0.y, leader = null;
    if (it0.bind) {
      let ax = null, ay = null;
      if (it0.bind.type === 'pipe' && dept.pipes && dept.pipes[it0.bind.ref]) {
        const pt = pointOnPath(dept.pipes[it0.bind.ref].points, it0.bind.at);
        if (pt) { ax = pt[0]; ay = pt[1]; }
      } else if (it0.bind.type === 'unit' && unitRect[it0.bind.ref]) {
        const u = unitRect[it0.bind.ref];
        const at = it0.bind.at == null ? 0.5 : it0.bind.at;
        const sd = it0.bind.side || 'right';
        if (sd === 'left') { ax = u.x - 2; ay = u.y + u.h * at; }
        else if (sd === 'top') { ax = u.x + u.w * at; ay = u.y - 2; }
        else if (sd === 'bottom') { ax = u.x + u.w * at; ay = u.y + u.h + 2; }
        else { ax = u.x + u.w + 2; ay = u.y + u.h * at; }
      }
      if (ax != null) {
        // fixed — координаты заданы в данных (колонки приборов)
        const spot = it0.fixed && it0.x != null && it0.y != null
          ? { x: it0.x, y: it0.y }
          : placeNear(ax, ay, w, boxH, instrTaken);
        bx = Math.round(spot.x);
        by = Math.round(spot.y);
        // выноска идёт к ближайшему краю поля, а не к центру: короче и не лезет под значения
        leader = { x1: ax, y1: ay, x2: Math.max(bx, Math.min(ax, bx + w)), y2: Math.max(by, Math.min(ay, by + boxH)) };
      }
    }
    instrTaken.push({ x: bx, y: by, w, h: boxH });

    if (leader) {
      el('line', { x1: leader.x1, y1: leader.y1, x2: leader.x2, y2: leader.y2, class: 'leader' }, gInstr);
      el('circle', { cx: leader.x1, cy: leader.y1, r: 2.4, class: 'leader-dot' }, gInstr);
    }
    const anyBad = rows.some((q) => q.bad), anyDev = rows.some((q) => q.dev);
    const g = el('g', {
      class: 'icard' + (anyBad ? ' bad' : anyDev ? ' dev' : '') + (sp != null ? ' instr-sp' : ''),
      'data-instr': it0.tag,
    }, gInstr);
    el('rect', { x: bx, y: by, width: w, height: boxH, rx: 5, class: 'cardbox' }, g);
    let yy = by + 1;
    for (const q of rows) {
      const gr = el('g', { 'data-instr': q.it.tag }, g);
      // невидимая полоса строки: клик по строке открывает свой прибор
      el('rect', { x: bx, y: yy, width: w, height: rowH(q), class: 'cardhit' }, gr);
      text(gr, bx + 6, yy + 13, q.it.tag, 'ctag');
      const vt = text(gr, bx + w - 6, yy + 13, q.label + (q.dev > 0 ? ' ▲' : q.dev < 0 ? ' ▼' : ''),
        'cval' + (q.bad ? ' bad' : q.dev ? ' dev' : q.r.asm ? ' asm' : ''), 'end');
      if (q.nm) {
        // шкала: норма в середине, по полторы ширины нормы с каждой стороны;
        // у нормы-числа (lo = hi) — ±20 % вокруг неё
        const span = q.nm.hi - q.nm.lo;
        const lo0 = span > 0 ? q.nm.lo - span * 1.5 : q.nm.lo * 0.8;
        const hi0 = span > 0 ? q.nm.hi + span * 1.5 : q.nm.hi * 1.2;
        const bw = w - 12, x0 = bx + 6, y0 = yy + 18;
        const sx = (v) => x0 + bw * Math.max(0, Math.min(1, (v - lo0) / ((hi0 - lo0) || 1)));
        el('rect', { x: x0, y: y0, width: bw, height: 5, rx: 2.5, class: 'nbar' }, gr);
        const a0 = sx(q.nm.lo), b0 = sx(q.nm.hi);
        el('rect', { x: Math.min(a0, b0 - 3), y: y0, width: Math.max(3, b0 - a0), height: 5, class: 'nband' + (q.nm.check ? '' : ' soft') }, gr);
        if (q.r.v != null && isFinite(q.r.v)) {
          el('rect', { x: sx(q.r.v) - 1.5, y: y0 - 3, width: 3, height: 11, class: 'nmark' + (q.bad ? ' bad' : q.dev ? ' dev' : '') }, gr);
        }
        const tt = el('title', {}, gr);
        tt.textContent = TR(q.it.tag + ': норма регламента ' + fmtVal(q.nm.lo, '') + (q.nm.hi !== q.nm.lo ? '…' + fmtVal(q.nm.hi, '') : '')
          + ' ' + (q.it.unit || '') + (q.nm.page ? ' (табл. 8.1, стр. ' + q.nm.page + ')' : '')
          + (q.nm.check ? '' : '. ' + (q.nm.why || 'отклонение не подсвечивается')));
      }
      yy += rowH(q);
      void vt;
    }
    if (sp != null) {
      el('rect', { x: bx + 3, y: yy, width: w - 6, height: 14, rx: 3, class: 'spbox' }, g);
      text(g, bx + w / 2, yy + 11, 'уст. ' + fmtVal(sp, /^WT-/.test(rows[0].it.tag) ? 'т/ч' : '%'), 'spval', 'middle');
    }
    if (anyBad || anyDev) {
      for (const q of rows) {
        if (!(q.bad || q.dev)) continue;
        const b = q.it.bind;
        if (b && b.type === 'unit') devUnits[b.ref] = devUnits[b.ref] === 'bad' || q.bad ? 'bad' : 'dev';
      }
    }
  }
  // аппарат с отклонением — рамка цвета отклонения
  for (const tag of Object.keys(devUnits)) {
    for (const u of gEq.querySelectorAll('.unit')) {
      if (u.getAttribute('data-tag') === tag) u.classList.add(devUnits[tag] === 'bad' ? 'devbad' : 'dev');
    }
  }
}

/* Обновление без перестройки: схема заново собирается в отдельном (невидимом) svg,
   а в видимом меняются только отличающиеся атрибуты и тексты. Раньше живой svg
   очищался и строился заново 4 раза в секунду: браузер перерисовывал весь чертёж,
   анимация движения начиналась заново, а плавающие панели поверх схемы на кадр
   пропадали («дёргание», видео владельца 17.11.2026). Узлы теперь живут между тактами. */
function morphAttrs(a, b) {
  const keepStyle = a.classList && a.classList.contains('flowdash') && b.classList.contains('flowdash');
  for (const at of Array.from(a.attributes)) {
    if (!b.hasAttribute(at.name) && !(keepStyle && at.name === 'style')) a.removeAttribute(at.name);
  }
  for (const at of Array.from(b.attributes)) {
    // у штриха движения фаза задана при создании: не трогаем, иначе анимация прыгнет
    if (keepStyle && at.name === 'style') continue;
    if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  }
}
function morphChildren(a, b) {
  const ac = Array.from(a.childNodes), bc = Array.from(b.childNodes);
  for (let i = 0; i < bc.length; i++) {
    const x = ac[i], y = bc[i];
    if (!x) { a.appendChild(y); continue; }
    if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName) { a.replaceChild(y, x); continue; }
    if (x.nodeType === 1) { morphAttrs(x, y); morphChildren(x, y); }
    else if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue;
  }
  for (let i = bc.length; i < ac.length; i++) a.removeChild(ac[i]);
}
function update(svg, dept, variant, valueOf, alarmUnits, opts) {
  if (!svg.firstChild) return render(svg, dept, variant, valueOf, alarmUnits, opts);
  const fresh = document.createElementNS(NS, 'svg');
  render(fresh, dept, variant, valueOf, alarmUnits, opts);
  for (const n of ['viewBox', 'preserveAspectRatio']) {
    if (svg.getAttribute(n) !== fresh.getAttribute(n)) svg.setAttribute(n, fresh.getAttribute(n));
  }
  morphChildren(svg, fresh);
}

const API = { render, update, morphChildren, COLORS, MEDIUM_GROUP, wrapLabel, cardSize, lineLabel, jumpPath };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else self.TwinScheme = API;
})();
