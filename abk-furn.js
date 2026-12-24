/*
 * Мебель и оборудование АБК (здание 141) для 3D-модели.
 * Источник: «Визуализация интерьера», этажи 1–3, 2026 (планы и виды помещений в трёх PDF).
 * Координаты местные, в метрах: n — на север от оси A, e — на восток от оси 1, h — от пола этажа.
 * Openspace 2 этажа (оси A–E, 3–4) — рендер владельца «Лаборатория 2 этаж АБК», 24.12.2026.
 * Места предметов сняты с планов рендеров, размеры мебели — типовые. Где вида или места на плане нет
 * (санузлы этажей, мужская и женская раздевалки 1 этажа), предметы расставлены по виду помещения.
 *
 * window.ABK_FURN(этаж) → {pos, nor, col} — массивы треугольников; этаж рисуется одним мешем.
 */
(function () {
  'use strict';

  const C = {
    white: 0xf1f1ee, wood: 0xc9a678, dark: 0x2b2d30, grey: 0x9a9da0, chair: 0x4b4f55, chairL: 0xb9b6b0,
    screen: 0x11161c, blue: 0x2aa3c4, green: 0x4f8a3c, lime: 0x6fbf4a, pot: 0xe4e2dc, tan: 0xa8602f,
    olive: 0x6d8b3a, sofa: 0xd9d2c8, sofaG: 0x8b8a88, taupe: 0x9c8f88, steel: 0xbfc4c7, stone: 0xd8d5ce,
    seat: 0x1f5f9e, walnut: 0x7a5a40, cactus: 0x3f6b3a,
    rug: 0xc9c4bb, glow: 0x1f9d55, plinth: 0xe6e3dc, brown: 0x7c5a3c, red: 0xb03a2e,
  };

  function kit() {
    const pos = [];
    const nor = [];
    const col = [];
    // порядок обхода вершин — по нормали, иначе двусторонний материал переворачивает её и грань выходит тёмной
    const quad = (a, b0, c, d0, n, k) => {
      const u = [0, 1, 2].map((i) => b0[i] - a[i]);
      const v = [0, 1, 2].map((i) => d0[i] - a[i]);
      const t = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2];
      const [b, d] = t < 0 ? [d0, b0] : [b0, d0];
      for (const p of [a, b, c, a, c, d]) { pos.push(...p); nor.push(...n); col.push(k[0], k[1], k[2]); }
    };
    const tri = (a, b0, c0, n, k) => {
      const t = (b0[2] - a[2]) * (c0[0] - a[0]) - (b0[0] - a[0]) * (c0[2] - a[2]);
      const [b, c] = t * n[1] < 0 ? [c0, b0] : [b0, c0];
      for (const p of [a, b, c]) { pos.push(...p); nor.push(...n); col.push(k[0], k[1], k[2]); }
    };
    const rgb = (hex) => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255];
    // группа: сдвиг и поворот; rot = 0 — «лицо» предмета смотрит на юг (−n), углы против часовой стрелки в плане (n, e)
    const at = (n0, e0, rot) => {
      const cs = Math.cos(rot * Math.PI / 180);
      const sn = Math.sin(rot * Math.PI / 180);
      const w = (u, v, h) => [n0 + u * cs - v * sn, h, e0 + u * sn + v * cs];
      const dir = (u, v) => [u * cs - v * sn, 0, u * sn + v * cs];
      const g = {
        // призма: центр (u, v), размеры du × dv, низ h0, высота h
        box(u, v, h0, du, dv, h, c) {
          const k = rgb(c);
          const a = du / 2;
          const b = dv / 2;
          const p = [[-a, -b], [a, -b], [a, b], [-a, b]].map(([x, y]) => [u + x, v + y]);
          const lo = p.map((q) => w(q[0], q[1], h0));
          const hi = p.map((q) => w(q[0], q[1], h0 + h));
          quad(hi[0], hi[1], hi[2], hi[3], [0, 1, 0], k);
          quad(lo[3], lo[2], lo[1], lo[0], [0, -1, 0], k);
          [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach((d, i) => {
            const j = (i + 1) % 4;
            quad(lo[i], lo[j], hi[j], hi[i], dir(d[0], d[1]), k);
          });
          return g;
        },
        // круглый столб или конус: d0 внизу, d1 вверху
        cyl(u, v, h0, d0, h, c, d1, seg) {
          const k = rgb(c);
          const N = seg || 12;
          const r0 = d0 / 2;
          const r1 = (d1 === undefined ? d0 : d1) / 2;
          for (let i = 0; i < N; i++) {
            const a = i / N * Math.PI * 2;
            const b = (i + 1) / N * Math.PI * 2;
            const m = (a + b) / 2;
            const pt = (r, t, y) => w(u + r * Math.cos(t), v + r * Math.sin(t), y);
            quad(pt(r0, a, h0), pt(r0, b, h0), pt(r1, b, h0 + h), pt(r1, a, h0 + h), dir(Math.cos(m), Math.sin(m)), k);
            tri(w(u, v, h0 + h), pt(r1, a, h0 + h), pt(r1, b, h0 + h), [0, 1, 0], k);
          }
          return g;
        },
      };
      return g;
    };
    return { at, pos, nor, col };
  }

  // ---------- предметы ----------
  function items(K) {
    const at = K.at;
    const F = {
      // кресло: сидящий смотрит на −u
      chair(n, e, rot, c) {
        const g = at(n, e, rot);
        g.box(0, 0, 0.03, 0.56, 0.06, 0.05, C.dark).box(0, 0, 0.03, 0.06, 0.56, 0.05, C.dark);
        g.cyl(0, 0, 0.08, 0.06, 0.36, C.steel, 0.06, 6);
        g.box(0, 0, 0.44, 0.48, 0.48, 0.08, c || C.chair).box(0.24, 0, 0.55, 0.06, 0.44, 0.55, c || C.chair);
        [-0.27, 0.27].forEach((v) => g.box(0.02, v, 0.64, 0.28, 0.05, 0.04, C.dark));
      },
      // монитор с клавиатурой: экран смотрит на +u (к сидящему)
      pc(n, e, rot, h) {
        const g = at(n, e, rot);
        const y = h || 0.75;
        g.box(-0.18, 0, y, 0.16, 0.2, 0.015, C.steel).box(-0.2, 0, y, 0.03, 0.05, 0.16, C.steel);
        g.box(-0.18, 0, y + 0.14, 0.03, 0.56, 0.34, C.screen).box(0.08, 0, y, 0.13, 0.42, 0.02, C.white);
      },
      // рабочее место: стол поперёк взгляда, сидящий со стороны +u
      desk(n, e, rot, o) {
        const p = Object.assign({ w: 1.3, d: 0.7, top: C.wood, chair: C.chair }, o);
        const g = at(n, e, rot);
        g.box(0, 0, 0.72, p.d, p.w, 0.03, p.top);
        [-1, 1].forEach((s) => g.box(0, s * (p.w / 2 - 0.03), 0, p.d - 0.1, 0.04, 0.72, p.leg || C.white));
        g.box(-0.02, p.w / 2 - 0.27, 0.06, 0.5, 0.4, 0.55, C.white);
        const r = rot * Math.PI / 180;
        const off = (u) => [n + u * Math.cos(r), e + u * Math.sin(r)];
        F.pc(...off(0), rot);
        F.chair(...off(p.d / 2 + 0.3), rot, p.chair);
      },
      // пара столов лицом друг к другу с перегородкой
      pair(n, e, rot, o) {
        const r = rot * Math.PI / 180;
        const d = (o && o.d || 0.7) / 2 + 0.02;
        F.desk(n + d * Math.cos(r), e + d * Math.sin(r), rot, o);
        F.desk(n - d * Math.cos(r), e - d * Math.sin(r), rot + 180, o);
        at(n, e, rot).box(0, 0, 0.75, 0.03, (o && o.w || 1.3) - 0.05, 0.3, C.grey);
      },
      // шкаф-стеллаж вдоль v; лицо на −u
      shelf(n, e, rot, L, o) {
        const p = Object.assign({ d: 0.4, h: 2.4, c: C.wood, open: true }, o);
        const g = at(n, e, rot);
        const N = Math.max(1, Math.round(L / 0.9));
        g.box(p.d / 2 - 0.02, 0, 0, 0.04, L, p.h, p.c);
        g.box(0, 0, p.h - 0.04, p.d, L, 0.04, p.c).box(0, 0, 0, p.d, L, 0.08, p.c);
        for (let i = 0; i <= N; i++) g.box(0, -L / 2 + 0.02 + (L - 0.04) * i / N, 0.08, p.d, 0.04, p.h - 0.12, p.c);
        for (let i = 0; i < N; i++) {
          const v = -L / 2 + L * (i + 0.5) / N;
          const closed = !p.open || i % 3 === 2;
          if (closed) { g.box(-p.d / 2 + 0.02, v, 0.08, 0.03, L / N - 0.06, p.h - 0.12, C.white); continue; }
          g.box(-p.d / 2 + 0.02, v, 0.08, 0.03, L / N - 0.06, 0.7, p.c);
          for (let y = 0.8; y < p.h - 0.3; y += 0.4) {
            g.box(0, v, y, p.d - 0.06, L / N - 0.06, 0.03, p.c);
            g.box(0.02, v - 0.1, y + 0.03, 0.2, L / N * 0.5, 0.24, [C.white, C.blue, C.dark, C.grey][(i + Math.round(y * 10)) % 4]);
          }
        }
      },
      cabinet(n, e, rot, L, h, d, c, top) {
        const g = at(n, e, rot);
        g.box(0, 0, 0.05, d || 0.45, L, (h || 0.8) - 0.08, c || C.white).box(0, 0, (h || 0.8) - 0.03, (d || 0.45) + 0.03, L + 0.03, 0.03, top || C.wood);
        const N = Math.max(1, Math.round(L / 0.8));
        for (let i = 1; i < N; i++) g.box(-(d || 0.45) / 2 - 0.004, -L / 2 + L * i / N, 0.08, 0.01, 0.012, (h || 0.8) - 0.16, C.dark);
      },
      printer(n, e, rot) {
        at(n, e, rot).box(0, 0, 0, 0.6, 0.6, 0.85, C.white).box(-0.31, 0, 0.3, 0.02, 0.5, 0.02, C.dark)
          .box(-0.31, 0, 0.55, 0.02, 0.5, 0.02, C.dark).box(0, 0, 0.87, 0.55, 0.58, 0.16, C.dark);
      },
      plant(n, e, h) {
        const g = at(n, e, 0);
        g.cyl(0, 0, 0, 0.3, 0.4, C.pot, 0.42).cyl(0, 0, 0.4, 0.05, (h || 1.5) * 0.3, C.brown, 0.05, 6);
        const y = 0.4 + (h || 1.5) * 0.2;
        g.cyl(0, 0, y, 0.35, (h || 1.5) * 0.3, C.green, 0.85, 8).cyl(0, 0, y + (h || 1.5) * 0.3, 0.85, (h || 1.5) * 0.4, C.green, 0.1, 8);
      },
      // тумба с зеленью
      planter(n, e, rot, L) {
        const g = at(n, e, rot);
        g.box(0, 0, 0.12, 0.38, L, 0.78, C.white);
        for (let v = -L / 2 + 0.2; v < L / 2 - 0.1; v += 0.3) g.cyl(0, v, 0.9, 0.3, 0.28, C.green, 0.12, 7);
        [-1, 1].forEach((s) => g.box(0, s * (L / 2 - 0.05), 0, 0.34, 0.04, 0.12, C.dark));
      },
      sofa(n, e, rot, L, c) {
        const g = at(n, e, rot);
        g.box(0, 0, 0.12, 0.85, L, 0.3, c).box(0.34, 0, 0.42, 0.18, L, 0.36, c);
        [-1, 1].forEach((s) => g.box(0, s * (L / 2 - 0.09), 0.42, 0.85, 0.18, 0.18, c));
        const N = Math.max(1, Math.round((L - 0.36) / 0.7));
        for (let i = 0; i < N; i++) g.box(-0.08, -L / 2 + 0.18 + (L - 0.36) * (i + 0.5) / N, 0.42, 0.62, (L - 0.36) / N - 0.03, 0.06, c);
        [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([a, b]) => g.box(a * 0.36, b * (L / 2 - 0.08), 0, 0.05, 0.05, 0.12, C.dark));
      },
      table(n, e, rot, dn, de, h, top, leg) {
        const g = at(n, e, rot);
        g.box(0, 0, h - 0.04, dn, de, 0.04, top);
        [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([a, b]) => g.box(a * (dn / 2 - 0.06), b * (de / 2 - 0.06), 0, 0.05, 0.05, h - 0.04, leg || C.dark));
      },
      // овальный стол переговоров вдоль n: N кресел с каждой стороны и по одному в торцах
      meeting(n, e, L, W, N, c, top) {
        const g = at(n, e, 0);
        g.box(0, 0, 0.71, L - W * 0.6, W, 0.05, top || C.wood);
        [-1, 1].forEach((s) => g.box(s * (L / 2 - W * 0.15), 0, 0.71, W * 0.3, W * 0.72, 0.05, top || C.wood));
        [-1, 1].forEach((s) => g.box(s * L * 0.26, 0, 0, 0.5, W * 0.5, 0.71, C.dark));
        g.box(0, 0, 0.761, 0.5, 0.25, 0.02, C.dark);
        for (let i = 0; i < N; i++) {
          const u = (i - (N - 1) / 2) * (L - 0.7) / N;
          F.chair(n + u, e + W / 2 + 0.38, 90, c);
          F.chair(n + u, e - W / 2 - 0.38, -90, c);
          if (i % 2) g.box(u, W / 2 - 0.28, 0.761, 0.34, 0.24, 0.015, C.grey);
        }
        F.chair(n + L / 2 + 0.42, e, 0, c);
        F.chair(n - L / 2 - 0.42, e, 180, c);
      },
      // экран на стене: лицо на −u
      tv(n, e, rot, w, h, y, c) { at(n, e, rot).box(0, 0, y === undefined ? 1.1 : y, 0.05, w, h, C.dark).box(-0.03, 0, (y === undefined ? 1.1 : y) + 0.03, 0.012, w - 0.06, h - 0.06, c || C.screen); },
      pic(n, e, rot, w, h) { at(n, e, rot).box(0, 0, 1.2, 0.03, w, h, C.dark).box(-0.02, 0, 1.24, 0.012, w - 0.08, h - 0.08, C.stone); },
      // шкафчики раздевалки в два лица и скамья под ними, вдоль v
      lockers(n, e, rot, L) {
        const g = at(n, e, rot);
        const N = Math.round(L / 0.4);
        g.box(0, 0, 0, 1.3, L + 0.3, 0.4, C.grey).box(0, 0, 0.4, 1.34, L + 0.34, 0.04, C.wood).box(0, 0, 0.44, 0.6, L, 1.8, C.stone);
        [-1, 1].forEach((s) => {
          for (let i = 1; i < N; i++) g.box(s * 0.302, -L / 2 + L * i / N, 0.46, 0.008, 0.012, 1.76, C.dark);
          for (let i = 0; i < N; i++) g.box(s * 0.31, -L / 2 + L * (i + 0.8) / N, 1.15, 0.03, 0.025, 0.4, C.dark);
          g.box(s * 0.302, 0, 1.34, 0.008, L, 0.012, C.dark);
        });
      },
      // ряд кабин вдоль v: N штук шириной w, дверь на −u; what: 'wc' | 'dush'
      stalls(n, e, rot, N, w, what) {
        const g = at(n, e, rot);
        const D = 1.15;
        const L = N * w;
        const y0 = what === 'dush' ? 0.1 : 0;
        if (y0) g.box(0, 0, 0, D + 0.1, L + 0.1, y0, C.stone);
        for (let i = 0; i <= N; i++) g.box(0, -L / 2 + i * w, y0 + 0.12, D, 0.03, 1.88, C.taupe);
        g.box(-D / 2, 0, y0 + 2.0, 0.04, L, 0.04, C.steel);
        for (let i = 0; i < N; i++) {
          const v = -L / 2 + (i + 0.5) * w;
          g.box(-D / 2, v, y0 + 0.12, 0.03, w - 0.1, 1.85, C.taupe).box(-D / 2 - 0.03, v + w / 2 - 0.16, y0 + 1.0, 0.03, 0.04, 0.12, C.steel);
          if (what === 'dush') {
            g.box(D / 2 - 0.06, v, y0 + 0.9, 0.03, 0.03, 1.1, C.steel).cyl(D / 2 - 0.22, v, y0 + 1.98, 0.22, 0.02, C.steel).box(D / 2 - 0.14, v, y0 + 2.0, 0.2, 0.03, 0.03, C.steel);
          } else {
            g.box(D / 2 - 0.12, v, y0 + 0.36, 0.18, 0.38, 0.4, C.white).cyl(D / 2 - 0.38, v, y0, 0.24, 0.38, C.white, 0.4).cyl(D / 2 - 0.38, v, y0 + 0.38, 0.42, 0.03, C.plinth);
          }
        }
      },
      // N умывальников с зеркалами вдоль v у стены (+u)
      sinks(n, e, rot, N) {
        const g = at(n, e, rot);
        for (let i = 0; i < N; i++) {
          const v = (i - (N - 1) / 2) * 0.85;
          g.box(0, v, 0.3, 0.48, 0.8, 0.5, C.white).box(0, v, 0.8, 0.5, 0.82, 0.05, C.plinth).cyl(-0.03, v, 0.851, 0.34, 0.006, C.grey);
          g.cyl(0.16, v, 0.85, 0.03, 0.2, C.steel, 0.03, 6).box(0.1, v, 1.03, 0.14, 0.03, 0.03, C.steel).box(0.235, v, 1.15, 0.015, 0.62, 0.75, C.blue === undefined ? C.steel : 0xc7d8de);
        }
        g.cyl(0, N * 0.425 + 0.22, 0, 0.26, 0.55, C.dark, 0.32);
      },
      urinals(n, e, rot, N) {
        const g = at(n, e, rot);
        for (let i = 0; i < N; i++) {
          const v = (i - (N - 1) / 2) * 0.75;
          g.box(0.12, v, 0.45, 0.1, 0.36, 0.65, C.white).box(-0.02, v, 0.45, 0.24, 0.34, 0.18, C.white).box(0, v + 0.375, 0.5, 0.4, 0.02, 0.75, C.stone);
        }
      },
      // лестничный марш в две нитки: подъём H, ширина марша w, вдоль v (от −v к +v и назад)
      stairs(n, e, rot, L, W, H) {
        const g = at(n, e, rot);
        const N = 12;
        const w = W / 2 - 0.1;
        const run = L - 1.5;
        for (let i = 0; i < N; i++) {
          const v = -L / 2 + 0.2 + run * (i + 0.5) / N;
          const y = H / 2 * (i + 1) / N;
          g.box(-W / 4, v, y - 0.16, w, run / N + 0.02, 0.15, C.stone);
          g.box(W / 4, v, H - y + H / 2 / N - 0.16, w, run / N + 0.02, 0.15, C.stone);
        }
        g.box(0, L / 2 - 0.68, H / 2 - 0.17, W - 0.1, 1.2, 0.16, C.stone);
        for (let i = 0; i <= N; i += 2) {
          const v = -L / 2 + 0.2 + run * i / N;
          g.box(-0.07, v, H / 2 * i / N, 0.03, 0.03, 0.95, C.dark).box(0.07, v, H - H / 2 * i / N, 0.03, 0.03, 0.95, C.dark);
        }
      },
      lift(n, e, dn, de) {
        const g = at(n, e, 0);
        g.box(0, 0, 0, dn, de, 0.08, C.dark).box(0, 0, 2.2, dn, de, 0.08, C.steel);
        g.box(0, -de / 2 + 0.03, 0.08, dn, 0.04, 2.12, C.steel).box(-dn / 2 + 0.03, 0, 0.08, 0.04, de, 2.12, C.steel).box(dn / 2 - 0.03, 0, 0.08, 0.04, de, 2.12, C.steel);
      },
      // изогнутая стенка по точкам
      wall(pts, t, h, c, h0) {
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          at((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI).box(0, 0, h0 || 0, L + t * 0.6, t, h, c);
        }
      },
      // звезда на три рабочих места
      star(n, e, rot, o) {
        const top = (o && o.top) || C.white;
        for (let i = 0; i < 3; i++) {
          const a = rot + i * 120;
          const r = a * Math.PI / 180;
          at(n, e, a).box(0.68, 0, 0.72, 1.35, 0.62, 0.03, top).box(0.7, 0, 0.75, 1.3, 0.03, 0.32, C.grey).box(1.3, 0, 0, 0.05, 0.55, 0.72, o ? C.white : C.dark);
          const b = a + 60;
          const q = b * Math.PI / 180;
          F.pc(n + 0.62 * Math.cos(q), e + 0.62 * Math.sin(q), b);
          at(n, e, b).box(0.45, 0, 0.72, 0.6, 0.8, 0.03, top);
          F.chair(n + 1.25 * Math.cos(q), e + 1.25 * Math.sin(q), b, C.dark);
          void r;
        }
      },
      // кресло с белой сетчатой спинкой и синим сиденьем; сидящий смотрит на −u
      chairW(n, e, rot) {
        const g = at(n, e, rot);
        g.box(0, 0, 0.03, 0.56, 0.06, 0.05, C.steel).box(0, 0, 0.03, 0.06, 0.56, 0.05, C.steel).cyl(0, 0, 0.08, 0.06, 0.36, C.steel, 0.06, 6);
        g.box(0, 0, 0.44, 0.48, 0.5, 0.08, C.seat).box(0.25, 0, 0.6, 0.04, 0.42, 0.5, C.stone);
        g.box(0.25, 0, 1.08, 0.05, 0.5, 0.05, C.white);
        [-0.24, 0.24].forEach((v) => g.box(0.25, v, 0.55, 0.05, 0.04, 0.55, C.white).box(0.02, v * 1.15, 0.66, 0.28, 0.05, 0.04, C.dark));
      },
      // остров на 6 мест вдоль e: по 3 с двух сторон, между ними короб с кактусами, со стороны коридора тумба с зеленью
      island(n, e, w) {
        const L = 3 * w;
        const D = 0.72;
        const g = at(n, e, 0);
        g.box(0, 0, 0, 0.3, L, 0.92, C.white);
        for (let v = -L / 2 + 0.14, i = 0; v < L / 2 - 0.05; v += 0.27, i++) {
          const h = [0.42, 0.22, 0.52, 0.3, 0.36][i % 5];
          g.cyl((i % 2 - 0.5) * 0.1, v, 0.92, 0.09, h, C.cactus, 0.07, 7);
          if (i % 3 === 0) g.box((i % 2 - 0.5) * 0.1, v + 0.07, 0.92 + h * 0.4, 0.045, 0.1, 0.045, C.cactus).box((i % 2 - 0.5) * 0.1, v + 0.11, 0.92 + h * 0.4, 0.045, 0.045, 0.16, C.cactus);
        }
        [1, -1].forEach((s) => {
          const u = s * (0.15 + D / 2);
          g.box(u, 0, 0.71, D, L, 0.04, C.walnut).box(u, L / 2 - 0.02, 0, D - 0.06, 0.04, 0.71, C.white);
          for (let i = 0; i < 3; i++) {
            const v = (i - 1) * w;
            g.box(u, v + w / 2 - 0.26, 0.05, 0.58, 0.42, 0.62, C.white);
            [0.25, 0.46].forEach((h) => g.box(u + s * 0.295, v + w / 2 - 0.26, h, 0.008, 0.42, 0.012, C.dark));
            F.pc(n + u, e + v - 0.12, s > 0 ? 0 : 180);
            F.chairW(n + s * (0.15 + D + 0.3), e + v - 0.12, s > 0 ? 0 : 180);
          }
        });
        const t = -L / 2 - 0.2;
        const B = 2 * D + 0.3;
        g.box(0, t, 0, B, 0.4, 0.75, C.white).box(0, t, 0.75, B + 0.02, 0.42, 0.24, C.walnut);
        [-0.36, 0, 0.36].forEach((u) => g.box(u, t - 0.202, 0.04, 0.012, 0.006, 0.7, C.dark));
        for (let u = -B / 2 + 0.16, i = 0; u < B / 2 - 0.05; u += 0.2, i++) g.cyl(u, t + (i % 2 - 0.5) * 0.12, 0.97, 0.14, 0.2 + (i % 3) * 0.04, C.green, 0.34, 7);
      },
      // пальма в белом кашпо: ствол и расходящиеся листья
      palm(n, e, h) {
        const g = at(n, e, 0);
        g.cyl(0, 0, 0, 0.3, 0.5, C.pot, 0.42).cyl(0, 0, 0.5, 0.06, h * 0.25, C.brown, 0.05, 6);
        for (let i = 0; i < 9; i++) {
          const q = at(n, e, i * 40);
          const y = 0.5 + h * 0.18 + (i % 3) * h * 0.1;
          q.box(0.09, 0, y, 0.05, 0.1, h * 0.28, C.green).box(0.22, 0, y + h * 0.22, 0.24, 0.14, 0.03, C.green).box(0.4, 0, y + h * 0.17, 0.16, 0.1, 0.03, C.green);
        }
      },
      // стена белых шкафов вдоль v, лицо на −u
      closet(n, e, rot, L) {
        const g = at(n, e, rot);
        const N = Math.round(L / 0.55);
        g.box(0, 0, 0, 0.5, L, 2.9, C.white);
        for (let i = 1; i < N; i++) g.box(-0.253, -L / 2 + L * i / N, 0.08, 0.008, 0.012, 2.75, C.grey);
      },
      // открытый деревянный стеллаж над белыми тумбами, лицо на −u
      niche(n, e, rot, L) {
        const g = at(n, e, rot);
        g.box(0, 0, 0, 0.5, L, 0.95, C.white).box(0.22, 0, 0.95, 0.05, L, 1.75, C.tan).box(0, 0, 2.7, 0.5, L, 0.2, C.white);
        for (let k = 0; k <= 4; k++) g.box(0, 0, 0.95 + k * 0.4325, 0.46, L, 0.03, C.walnut);
        for (let k = 0; k < 4; k++) {
          const y = 0.98 + k * 0.4325;
          const v0 = k % 2 ? 0.25 : -0.25;
          g.box(0, v0, y, 0.44, 0.03, 0.4, C.walnut);
          [-0.65, 0.6].forEach((v, i) => g.box(0, v, y, 0.2, 0.36, 0.22 + 0.04 * ((k + i) % 2), [C.white, C.dark, C.grey, C.stone][(k + i) % 4]));
        }
      },
      // шкаф щитовой или серверный
      rack(n, e, rot, N) {
        for (let i = 0; i < N; i++) {
          at(n, e, rot).box(0, (i - (N - 1) / 2) * 0.8, 0, 0.8, 0.78, 2.1, C.grey).box(-0.41, (i - (N - 1) / 2) * 0.8, 0.1, 0.015, 0.68, 1.9, C.dark);
        }
      },
    };
    return F;
  }

  // санузел между осями 1/E и F, e 9,5–17 (одинаков на трёх этажах)
  function wc(F) {
    F.stalls(36.75, 14.8, 0, 4, 1.0, 'wc');
    F.stalls(36.75, 10.9, 0, 2, 1.0, 'wc');
    F.wall([[33.5, 12.4], [37.3, 12.4]], 0.08, 2.6, C.stone);
    F.urinals(33.6, 15.4, 180, 3);
    F.sinks(33.68, 13.4, 180, 1);
    F.sinks(33.68, 10.9, 180, 2);
  }
  const lane = (F, H) => {
    F.stairs(13.15, 2.2, 90, 3.5, 3.9, H);
    F.lift(9.4, 6.1, 1.9, 1.9);
    F.stairs(31.65, 13.3, 0, 6.6, 3.0, H);
  };

  const FLOORS = {
    1(F, at) {
      // комната для компании, E–F: четыре «звезды»
      [[32.1, 2.1, 20], [32.1, 5.4, -20], [35.4, 2.1, 160], [35.4, 5.4, 200]].forEach((q) => F.star(...q));
      F.shelf(30.35, 3.6, 180, 4.6);
      // комната на 4 места, D–1/D
      F.pair(24.9, 1.6, 90, {}); F.pair(24.9, 4.9, 90, {});
      F.planter(24.0, 3.25, 90, 0.9);
      F.shelf(22.85, 3.6, 180, 5.4, { c: C.dark });
      // комната на 12 мест, C–D
      [16.6, 18.7, 20.8].forEach((n) => { [1.0, 2.35, 3.7, 5.05].forEach((e) => F.desk(n, e, 0, { w: 1.3 })); F.planter(n, 6.05, 90, 1.0); });
      F.shelf(15.32, 2.6, 180, 3.6);
      // техпомещение
      F.rack(26.75, 3.4, 180, 5);
      // раздевалки и душевые
      F.lockers(2.3, 3.4, 0, 4.4); F.lockers(5.0, 3.4, 0, 4.4);
      F.stalls(6.85, 6.4, 0, 2, 0.95, 'wc'); F.sinks(0.35, 6.4, 180, 2);
      F.stalls(3.9, 8.2, 270, 6, 0.95, 'dush'); F.stalls(3.9, 11.7, 90, 6, 0.95, 'dush');
      F.lockers(9.4, 2.2, 0, 3.2);
      F.stalls(6.8, 14.7, 0, 4, 0.95, 'dush');
      F.lockers(1.9, 14.4, 0, 3.2);
      // шоурум: зона отдыха
      at(23.7, 14.4, 0).cyl(0, 0, 0, 5.4, 0.015, C.rug, 5.4, 36);
      const arc = (n0, e0, r, a0, a1) => { const p = []; for (let i = 0; i <= 8; i++) { const a = (a0 + (a1 - a0) * i / 8) * Math.PI / 180; p.push([n0 + r * Math.cos(a), e0 + r * Math.sin(a)]); } return p; };
      F.wall(arc(23.6, 14.5, 1.75, 40, 130), 0.8, 0.42, C.sofa); F.wall(arc(23.6, 14.5, 2.1, 40, 130), 0.22, 0.75, C.sofa);
      F.wall(arc(23.4, 14.9, 1.75, 220, 320), 0.8, 0.42, C.sofa); F.wall(arc(23.4, 14.9, 2.1, 220, 320), 0.22, 0.75, C.sofa);
      F.sofa(25.7, 14.75, 0, 0.8, C.olive); F.sofa(25.4, 13.5, -30, 0.8, C.olive);
      at(23.4, 14.8, 0).cyl(0, 0, 0, 0.5, 0.36, C.dark, 0.3).cyl(0, 0, 0.36, 1.0, 0.05, C.dark, 1.0, 20);
      // макет завода
      const M = at(15.4, 14.35, 0);
      M.cyl(0, 0, 0, 1.7, 0.75, C.steel, 3.3, 36).cyl(0, 0, 0.75, 3.3, 0.08, C.steel, 3.3, 36).cyl(0, 0, 0.83, 3.0, 0.03, C.lime, 3.0, 36);
      [[-0.9, -0.5], [-0.3, -0.7], [0.4, -0.8], [0.9, -0.3], [-0.8, 0.3], [0.1, 0.1], [0.7, 0.5], [-0.2, 0.8]].forEach(([u, v], i) => {
        if (i % 2) M.cyl(u, v, 0.86, 0.32, 0.14 + i * 0.02, C.white, 0.32, 12); else M.box(u, v, 0.86, 0.45, 0.3, 0.12 + i * 0.015, C.grey);
      });
      M.cyl(0.35, 0.6, 0.86, 0.07, 0.5, C.white, 0.05, 8).cyl(-0.55, -0.1, 0.86, 0.12, 0.34, C.steel, 0.12, 10);
      // стенды шоурума
      F.wall([[10.75, 15.1], [11.1, 14.1], [11.8, 13.1], [12.6, 12.4], [13.3, 12.05]], 0.12, 3.0, C.grey);
      F.wall([[9.2, 12.6], [10.0, 11.95], [10.7, 11.3], [11.0, 10.5], [11.3, 9.75], [12.0, 8.9], [13.1, 8.25]], 0.16, 3.0, C.white);
      F.wall([[7.9, 11.6], [7.85, 10.6], [8.1, 9.6], [8.8, 8.6], [9.8, 7.9]], 0.16, 3.0, C.white);
      F.wall([[9.25, 12.35], [10.0, 11.75], [10.6, 11.2]], 0.2, 1.1, C.blue, 1.2);
      // ресепшн
      F.wall([[22.9, 9.35], [14.6, 9.35]], 0.35, 3.2, C.white); F.wall([[14.6, 9.35], [14.6, 11.4]], 0.35, 3.2, C.white);
      at(17.5, 11.0, 0).box(0, 0, 0, 3.1, 0.6, 1.0, C.white).box(0, 0.08, 1.0, 3.2, 0.7, 0.05, C.plinth);
      at(19.8, 11.1, 0).box(0, 0, 0, 1.4, 0.6, 0.75, C.stone);
      F.pc(18.2, 10.95, 270, 1.05); F.pc(16.8, 10.95, 270, 1.05); F.chair(18.2, 10.25, 270); F.chair(16.8, 10.25, 270);
      // стена с логотипом и флаги
      at(29.8, 13.5, 0).box(0, 0, 0.3, 0.08, 6.0, 2.8, C.wood).box(-0.05, 0, 1.5, 0.03, 2.6, 0.7, C.blue);
      [[15.6, C.lime], [11.4, C.blue]].forEach(([e, c]) => at(29.2, e, 0).cyl(0, 0, 0, 0.35, 0.05, C.steel).cyl(0, 0, 0.05, 0.04, 2.4, C.steel, 0.04, 6).box(-0.02, 0.2, 1.1, 0.04, 0.4, 1.2, c));
      F.plant(28.6, 16.4, 1.8); F.plant(9.3, 16.2, 1.8);
      wc(F); lane(F, 4.75);
    },
    2(F, at) {
      // две комнаты по 3 места, A–B
      [1.1, 3.3, 5.9].forEach((e) => { F.desk(1.15, e, 180, { chair: C.chairL }); F.desk(6.2, e, 0, { chair: C.chairL }); });
      F.shelf(3.5, 4.3, 0, 4.4, { open: false, d: 0.45 }); F.shelf(4.1, 4.3, 180, 4.4, { open: false, d: 0.45 });
      F.printer(3.4, 1.2, 0); F.printer(4.2, 1.2, 180);
      // душевая
      F.stalls(9.4, 0.75, 270, 3, 0.95, 'dush'); F.sinks(7.85, 2.6, 180, 1);
      // конференц-зал на 16 мест
      F.meeting(21.0, 3.7, 5.9, 1.5, 7, C.chairL, C.stone);
      F.tv(15.12, 3.7, 180, 1.9, 1.1); F.shelf(15.3, 1.3, 180, 1.6); F.shelf(15.3, 6.2, 180, 1.6);
      F.plant(17.0, 0.5, 1.4); F.plant(25.4, 0.5, 1.4); F.cabinet(24.6, 7.15, 90, 2.8);
      [18.4, 21.0, 23.6].forEach((n) => at(n, 3.7, 0).cyl(0, 0, 0.761, 0.14, 0.1, C.pot).cyl(0, 0, 0.86, 0.2, 0.2, C.green, 0.05, 7));
      // подсобное помещение конференц-зала
      F.sofa(29.4, 2.6, 0, 2.2, C.tan); F.sofa(28.0, 0.75, 270, 1.0, C.tan); F.sofa(28.0, 4.5, 90, 1.0, C.tan);
      F.table(27.95, 2.6, 0, 0.8, 1.4, 0.4, C.dark); F.cabinet(29.65, 5.8, 0, 2.0, 0.8, 0.45, C.stone, C.white);
      at(29.4, 4.15, 0).cyl(0, 0, 0, 0.3, 0.5, C.white, 0.45); F.plant(29.4, 0.6, 1.7); F.pic(29.92, 2.1, 0, 0.8, 1.1); F.pic(29.92, 3.1, 0, 0.8, 1.1);
      // комната для компании на 16 мест
      [31.9, 35.4].forEach((n) => [1.6, 2.85, 4.1, 5.35].forEach((e) => F.pair(n, e, 0, { w: 1.24, d: 0.66, top: C.white, chair: C.grey })));
      F.planter(33.65, 2.0, 0, 1.2); F.planter(33.65, 4.8, 0, 1.2);
      F.shelf(35.2, 7.22, 90, 3.6); F.printer(32.4, 7.1, 90);
      // Openspace (рендер владельца 24.12.2026): окна — восток и торец у оси A, к коридору — колонны без стены
      [11.8, 16.6, 21.4, 26.2].forEach((n) => F.island(n, 13.35, 1.5));
      F.star(5.9, 11.75, 20, { top: C.wood }); F.star(5.9, 15.05, -20, { top: C.wood });
      [7.5, 15, 22.5].forEach((n) => at(n, 9.5, 0).box(0, 0, 0, 0.6, 0.6, 3.7, C.white).box(0, 0, 0, 0.64, 0.64, 0.12, C.taupe));
      [9.0, 14.2, 19.0, 23.8].forEach((n) => F.palm(n, 16.45, 2.0)); F.palm(0.7, 16.3, 2.0);
      // торец у оси E: белые шкафы и открытый стеллаж посередине
      [[10.95, 2.7], [15.55, 2.7]].forEach(([e, L]) => F.closet(29.65, e, 0, L));
      F.niche(29.65, 13.25, 0, 1.9);
      // подвесные указатели у колонн (надпись на рендере — заглушка, здесь щит пустой)
      [6.3, 13.8, 21.3].forEach((n) => { const g = at(n, 9.9, 0); g.box(0, 0, 2.45, 0.05, 1.1, 0.3, C.white); [-0.4, 0.4].forEach((v) => g.box(0, v, 2.75, 0.015, 0.015, 0.95, C.dark)); });
      wc(F); lane(F, 4.15);
    },
    3(F, at) {
      // диспетчерская: видеостена, пульты, шкафы и пост пожарной сигнализации стоят по чертежам КИП (kip-data.js),
      // здесь только шкафы и растения с рендера
      F.shelf(22.75, 3.4, 180, 5.0, { d: 0.35 }); F.plant(30.7, 0.6, 1.6); F.cabinet(30.35, 4.2, 180, 3.2);
      // офисы на 6 мест
      const office = (n0, east) => {
        const e = (v) => (east ? 9.5 + v : 7.5 - v);
        [-0.67, 0.67].forEach((d) => { F.pair(n0 + 5.4 + d, e(2.8), 90, { w: 1.3 }); F.desk(n0 + 5.4 + d, e(6.6), east ? 270 : 90, { w: 1.3 }); });
        F.wall([[n0 + 6.85, e(1.2)], [n0 + 6.85, e(4.4)]], 0.05, 1.1, C.wood); F.wall([[n0 + 4.0, e(1.6)], [n0 + 4.0, e(4.0)]], 0.05, 1.1, C.wood);
        F.shelf(n0 + 0.3, e(4.0), 180, 5.4, { open: false }); F.printer(n0 + 0.45, e(0.75), 180); F.plant(n0 + 1.4, e(6.9), 1.6);
      };
      office(22.5, true); office(15, true); office(15, false);
      // зал для конференций на 12 мест
      F.meeting(11.2, 13.3, 4.6, 1.5, 5, C.chairL); F.shelf(14.7, 13.3, 0, 6.6); F.tv(7.62, 13.3, 180, 2.0, 1.1);
      F.sofa(11.2, 16.4, 90, 2.0, C.tan); F.sofa(13.3, 16.4, 90, 0.95, C.tan); F.sofa(9.1, 16.4, 90, 0.95, C.tan); F.plant(8.2, 16.4, 1.7);
      // кабинет генерального директора
      F.desk(5.0, 14.4, 0, { w: 2.1, d: 0.9, leg: C.dark }); at(5.4, 13.2, 0).box(0, 0, 0, 1.5, 0.5, 0.7, C.dark);
      F.shelf(7.2, 14.2, 0, 3.0, { h: 2.0 }); F.tv(3.1, 14.2, 180, 1.6, 0.9);
      F.sofa(4.9, 16.4, 60, 0.85, C.taupe); F.sofa(3.6, 16.4, 120, 0.85, C.taupe); at(4.25, 15.75, 0).cyl(0, 0, 0, 0.35, 0.42, C.dark, 0.6, 16); F.plant(6.7, 16.5, 1.7);
      // приёмная
      F.sofa(1.7, 16.45, 90, 1.7, C.sofaG); F.sofa(0.55, 14.8, 180, 2.0, C.sofaG); F.sofa(1.8, 13.3, 270, 0.95, C.sofaG);
      F.table(1.7, 14.8, 0, 0.7, 1.1, 0.38, C.dark); F.tv(2.92, 14.8, 0, 1.4, 0.8); F.desk(0.9, 12.0, 0, { w: 1.4 }); F.plant(0.5, 16.4, 1.7);
      // санузел директора
      F.stalls(5.7, 10.2, 90, 1, 1.0, 'wc'); F.stalls(4.0, 10.6, 180, 2, 0.95, 'wc'); F.sinks(7.2, 10.8, 0, 1);
      // комнаты главного инженера и заместителя; офис у лифта
      [2.0, 4.9].forEach((e) => { F.pair(5.9, e, 0, { w: 1.4 }); F.pair(2.0, e, 0, { w: 1.4 }); });
      F.cabinet(4.05, 3.4, 180, 2.4); F.printer(4.15, 6.7, 180); F.cabinet(0.3, 6.6, 180, 1.4);
      F.desk(9.6, 1.4, 90, {}); F.cabinet(7.8, 2.2, 180, 2.4);
      wc(F); F.lift(9.4, 6.1, 1.9, 1.9);
    },
  };

  const FURN = function (floor) {
    const K = kit();
    FLOORS[floor](items(K), K.at);
    return { pos: K.pos, nor: K.nor, col: K.col };
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = FURN;
  if (typeof window !== 'undefined') window.ABK_FURN = FURN;
})();
