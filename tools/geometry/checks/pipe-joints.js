'use strict';

// Стыки: каждый конец трубы должен приходить в аппарат (штуцер, стенку), в другую трубу или в строительную
// конструкцию (лоток, пол, приямок). Концы без стыка бывают и по проекту — дренаж над лотком, сброс в атмосферу,
// заглушка коллектора, вентиль отбора, поэтому у проверки есть базовая линия: новых висящих концов быть не должно.
// Кабельные трассы (comm, pwr) кончаются у колодцев и камер, их концы не считаются.
module.exports = {
  name: 'pipe-joints',
  title: 'Концы труб без стыка с аппаратом или трубой',
  evaluate: () => {
    const T = window.__T;
    T.scene.updateMatrixWorld(true);
    const tubes = new Set(T.flowObjs.map((o) => o.tube));
    const tagOf = (o) => { for (let p = o; p; p = p.parent) if (p.userData && p.userData.tag) return p.userData.tag; return ''; };
    const eq = [];
    T.scene.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || tubes.has(o) || o.userData.flow || o.userData.inner || !tagOf(o)) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      eq.push({ o, box: o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld) });
    });
    const tri = new THREE.Triangle();
    const q = new THREE.Vector3();
    // есть ли поверхность аппарата ближе lim к точке e
    const nearEq = (e, lim) => eq.some(({ o, box }) => {
      if (box.distanceToPoint(e) > lim) return false;
      const P = o.geometry.attributes.position;
      const I = o.geometry.index;
      const n = I ? I.count : P.count;
      const at = (v, k) => v.fromBufferAttribute(P, I ? I.getX(k) : k).applyMatrix4(o.matrixWorld);
      for (let i = 0; i < n; i += 3) {
        at(tri.a, i); at(tri.b, i + 1); at(tri.c, i + 2);
        if (tri.closestPointToPoint(e, q).distanceTo(e) <= lim) return true;
      }
      return false;
    });
    // конец трубы внутри полого патрубка или фланца: стенка есть с двух противоположных сторон
    const inRing = (e, lim) => eq.some(({ o, box }) => {
      if (box.distanceToPoint(e) > 0.03) return false;
      const P = o.geometry.attributes.position;
      const I = o.geometry.index;
      const n = I ? I.count : P.count;
      const at = (v, k) => v.fromBufferAttribute(P, I ? I.getX(k) : k).applyMatrix4(o.matrixWorld);
      const dirs = [];
      for (let i = 0; i < n; i += 3) {
        at(tri.a, i); at(tri.b, i + 1); at(tri.c, i + 2);
        tri.closestPointToPoint(e, q).sub(e);
        const l = q.length();
        if (l > lim || l < 1e-6) continue;
        const v = q.clone().divideScalar(l);
        if (dirs.some((d) => d.dot(v) < -0.9)) return true;
        if (dirs.length < 200) dirs.push(v);
      }
      return false;
    });
    const pipes = T.flowObjs.filter((o) => !['solid', 'comm', 'pwr', 'cctv'].includes(o.s)).map((o) => {
      const pts = T.ptsOf(o);
      const r = T.rOf(o);
      return { o, pts, r, box: new THREE.Box3().setFromPoints(pts).expandByScalar(r + 0.05) };
    });
    const seg = new THREE.Line3();
    const rc = new THREE.Raycaster();
    const out = [];
    for (const p of pipes) {
      for (const k of [0, 1]) {
        const e = k ? p.pts[p.pts.length - 1] : p.pts[0];
        const b = k ? p.pts[p.pts.length - 2] : p.pts[1];
        const tee = pipes.some((g) => g !== p && g.box.containsPoint(e)
          && g.pts.some((v, i) => i && seg.set(g.pts[i - 1], v).closestPointToPoint(e, true, q).distanceTo(e) < g.r + 0.03));
        if (tee || nearEq(e, Math.max(0.03, p.r * 0.5)) || inRing(e, p.r * 1.1)) continue;
        // конец внутри аппарата: последний участок проходит через его поверхность
        const d = b.clone().sub(e);
        rc.set(e, d.clone().normalize());
        rc.far = Math.min(d.length(), 8);
        const hit = eq.some(({ o, box }) => {
          if (!rc.ray.intersectsBox(box)) return false;
          const mats = [].concat(o.material);
          const side = mats.map((m) => m.side);
          const mask = o.layers.mask;
          mats.forEach((m) => { m.side = THREE.DoubleSide; });
          o.layers.mask = 1;
          const h = rc.intersectObject(o, false).length > 0;
          mats.forEach((m, i) => { m.side = side[i]; });
          o.layers.mask = mask;
          return h;
        });
        if (hit) continue;
        out.push(`${p.o.f.net ? '' : '● '}${p.o.f.code || p.o.s} конец ${k + 1} у [${e.x.toFixed(1)}, ${e.y.toFixed(1)}, ${e.z.toFixed(1)}]`);
      }
    }
    // штуцеры из таблицы NOZZLE_FIT должны стоять у концов труб
    const ends = pipes.flatMap((p) => [p.pts[0], p.pts[p.pts.length - 1]]);
    (window.NOZZLE_FIT || []).forEach(([t, tip, dd]) => {
      const w = T.P(tip[0] + dd[0], tip[1] + dd[1], tip[2] + dd[2]);
      if (!ends.some((e) => e.distanceTo(w) < 0.12)) out.push(`● штуцер ${t} сдвинут, а трубы у него нет: [${tip.join(', ')}]`);
    });
    // недостающие стыки из таблицы PIPE_END: если трассу передвинули, запись больше ни к чему не относится
    (window.PIPE_END || []).forEach((v) => { if (!v.ok) out.push(`● стык PIPE_END ${v[0]} без трубы: [${v[2].join(', ')}]`); });
    return out;
  },
};
