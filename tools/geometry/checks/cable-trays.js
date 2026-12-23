'use strict';

// Кабельные лотки слоя «Кабели»: лоток не должен проходить сквозь трубу или аппарат.
// Ось лотка берётся из cables.js; труба — по оси и радиусу, аппарат — луч вдоль лотка,
// который входит в тело аппарата и выходит из него; балка и колонна эстакады — лучи по оси, бортам, дну и верху.
module.exports = {
  name: 'cable-trays',
  title: 'Кабельные лотки сквозь трубы и оборудование',
  evaluate: () => {
    const T = window.__T, D = window.CABLE_DATA, out = {};
    if (!D) return out;
    const segDist = (p1, q1, p2, q2) => {
      const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2);
      const a = d1.dot(d1) || 1e-9, e = d2.dot(d2) || 1e-9, f = d2.dot(r), c = d1.dot(r), b = d1.dot(d2);
      const den = a * e - b * b, cl = (x) => Math.max(0, Math.min(1, x));
      let s = den > 1e-9 ? cl((b * f - c * e) / den) : 0, t = (b * s + f) / e;
      if (t < 0) { t = 0; s = cl(-c / a); } else if (t > 1) { t = 1; s = cl((b - c) / a); }
      const A = p1.clone().addScaledVector(d1, s), B = p2.clone().addScaledVector(d2, t);
      return { d: A.distanceTo(B), p: A, v: B.sub(A) };
    };
    const pipes = [];
    T.flowObjs.forEach((fo) => {
      const p = T.ptsOf(fo);
      for (let i = 1; i < p.length; i++) pipes.push({ a: p[i - 1], b: p[i], r: T.rOf(fo), n: fo.f.code || fo.f.s });
    });
    // стойки и балки эстакад (RACKS) — материал бетона эстакады, своей позиции у них нет
    const rack = [];
    T.scene.traverse((o) => { if (o.isMesh && o.material && o.material.color && o.material.color.getHexString() === '85837d') rack.push(o); });
    const seen = [];
    Object.keys(T.byTag).forEach((tag) => T.byTag[tag].forEach((o) => o.traverse((m) => {
      if (m.isMesh && m.geometry && !(m.userData && m.userData.flow)) seen.push({ m, tag });
    })));
    const tagOf = new Map(seen.map((x) => [x.m, x.tag])), meshes = [...tagOf.keys()];
    const rc = new THREE.Raycaster();
    [].concat(D.kipTrays || [], D.lvTrays || [], D.hvTrays || []).forEach(([sheet, w, h, pts]) => {
      for (let i = 1; i < pts.length; i++) {
        const a = T.P(...pts[i - 1]), b = T.P(...pts[i]), dir = b.clone().sub(a), len = dir.length();
        if (len < 0.05) continue;
        dir.divideScalar(len);
        pipes.forEach((q) => {
          // трасса в земле идёт в этих же трубах 0,4 кВ (LV_NET в pipes-net.js)
          if (/в земле/.test(sheet) && /^Кабели 0,4 кВ/.test(q.n)) return;
          const r = segDist(a, b, q.a, q.b);
          if (r.d > q.r + w) return;
          const dv = Math.abs(r.v.y), dh = Math.hypot(r.v.x, r.v.z), vert = Math.abs(dir.y) > 0.9;
          const hit = vert ? r.d < q.r + h / 2 : dv < q.r + h / 2 - 0.01 && dh < q.r + w / 2 - 0.01;
          if (hit) out[`${sheet}|труба ${q.n}|${r.p.toArray().map((v) => v.toFixed(1))}`] = 1;
        });
        const up = Math.abs(dir.y) > 0.9;
        // у стояка ширина та же, что у соседнего горизонтального участка
        const near = up ? pts.slice(1).map((q, j) => T.P(...q).sub(T.P(...pts[j])).normalize()).map((d, j) => [Math.abs(j - i + 1), d]).filter((q) => Math.abs(q[1].y) < 0.9).sort((x, y) => x[0] - y[0])[0] : null;
        const d0 = up ? (near ? near[1] : new THREE.Vector3(1, 0, 0)) : dir, side = new THREE.Vector3(-d0.z, 0, d0.x).normalize();
        [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([s, v]) => {
          const o = a.clone().addScaledVector(side, s * (w / 2 - 0.01));
          if (!up) o.y += v * (h / 2 - 0.01);
          rc.set(o, dir); rc.far = len;
          rc.intersectObjects(rack, false).forEach((x) => { out[`${sheet}|эстакада|${x.point.toArray().map((q) => q.toFixed(0))}`] = 1; });
        });
        rc.set(a, dir); rc.far = len;
        rc.intersectObjects(meshes, false).forEach((x) => {
          const tag = tagOf.get(x.object);
          // стены и перекрытия лоток проходит насквозь; по трубе SK-11301 он поднимается через её площадки
          if (/^b\d/.test(tag) || tag === 'SK-11301') return;
          out[`${sheet}|${tag}|${x.point.toArray().map((v) => v.toFixed(1))}`] = 1;
        });
      }
    });
    return out;
  },
  extract: (r) => Object.keys(r).sort(),
};
