'use strict';

// Пересечения труб по осям и диаметрам: точное расстояние между всеми участками двух трасс.
// pipe-pipe смотрит только на длинные совпадения и пропускает короткие пересечения; здесь
// считается любая пара труб ближе суммы радиусов. Не ошибка, если конец одной трубы лежит
// на другой (врезка, тройник) или обе приходят в один штуцер.
module.exports = {
  name: 'pipe-exact',
  title: 'Пересечения труб по осям и диаметрам',
  evaluate: () => {
    const T = window.__T;
    const TOL = 0.005; // касание стенками до 5 мм — не пересечение
    const TEE = 0.02; // допуск врезки: конец трассы лежит на стенке или внутри другой трубы
    const cl = (x) => Math.max(0, Math.min(1, x));
    // кратчайшее расстояние между отрезками p1–q1 и p2–q2 и точка на первом
    const segSeg = (p1, q1, p2, q2) => {
      const d1 = q1.clone().sub(p1);
      const d2 = q2.clone().sub(p2);
      const r = p1.clone().sub(p2);
      const a = d1.dot(d1);
      const e = d2.dot(d2);
      const f = d2.dot(r);
      let s = 0;
      let t = 0;
      if (a < 1e-9) t = e < 1e-9 ? 0 : cl(f / e);
      else {
        const c = d1.dot(r);
        if (e < 1e-9) s = cl(-c / a);
        else {
          const b = d1.dot(d2);
          const D = a * e - b * b;
          s = D > 1e-9 ? cl((b * f - c * e) / D) : 0;
          t = (b * s + f) / e;
          if (t < 0) { t = 0; s = cl(-c / a); } else if (t > 1) { t = 1; s = cl((b - c) / a); }
        }
      }
      const A = p1.clone().addScaledVector(d1, s);
      return { d: A.distanceTo(p2.clone().addScaledVector(d2, t)), at: A };
    };
    const pipes = T.flowObjs.filter((o) => o.s !== 'solid').map((o) => {
      const pts = T.ptsOf(o);
      const r = T.rOf(o);
      const box = new THREE.Box3().setFromPoints(pts).expandByScalar(r);
      return { o, pts, r, box, name: o.f.code || o.s };
    });
    const onPipe = (e, p) => p.pts.some((q, k) => k && segSeg(e, e, p.pts[k - 1], q).d < p.r + TEE);
    // у стенок камеры кабельного колодца нитки защитных труб рядом — это не пересечение
    const wells = window.LV_WELL ? [...LV_WELL.comm, ...LV_WELL.pwr] : [];
    const inWell = (a) => wells.some(([X, Y]) => Math.hypot(a.x - (Y - 2400), a.z + (X - 5300)) < 1);
    const out = [];
    for (let i = 0; i < pipes.length; i++) {
      for (let j = i + 1; j < pipes.length; j++) {
        const A = pipes[i];
        const B = pipes[j];
        if (!A.box.intersectsBox(B.box)) continue;
        let best = null;
        for (let k = 1; k < A.pts.length; k++) {
          for (let m = 1; m < B.pts.length; m++) {
            const h = segSeg(A.pts[k - 1], A.pts[k], B.pts[m - 1], B.pts[m]);
            if (h.d < A.r + B.r - TOL && (!best || h.d < best.d)) best = h;
          }
        }
        if (!best) continue;
        const tee = [A.pts[0], A.pts[A.pts.length - 1]].some((e) => onPipe(e, B))
          || [B.pts[0], B.pts[B.pts.length - 1]].some((e) => onPipe(e, A));
        if (tee) continue;
        if (A.o.f.dashed && B.o.f.dashed && inWell(best.at)) continue;
        if (A.o.f.dashed && A.name === B.name) continue; // участки одной кабельной цепи лежат в одной траншее
        out.push(`${A.name} ↔ ${B.name}, оси ${best.d.toFixed(2)} м у [${best.at.x.toFixed(1)}, ${best.at.y.toFixed(1)}, ${best.at.z.toFixed(1)}]`);
      }
    }
    return out;
  },
};
