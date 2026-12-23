'use strict';

// Приборы слоя КИП: попадание в чужое оборудование, трубы и здания
// (своя трасса и аппарат-хозяин исключены) и пересечения приборов между собой.
module.exports = {
  name: 'kip-overlaps',
  title: 'Пересечения приборов КИП',
  evaluate: () => {
    const T = window.__T;
    const S = T.scene;
    const K = T.KIP;
    const out = [];

    const kipSet = new Set();
    K.g.traverse((o) => kipSet.add(o));

    const owner = (m) => {
      let x = m;
      while (x) {
        if (x.userData && x.userData.tag) return x.userData.tag;
        x = x.parent;
      }
      return m.userData && m.userData.flow
        ? ('труба ' + (m.userData.flow.code
            || [m.userData.flow.ea || m.userData.flow.a, m.userData.flow.eb || m.userData.flow.b]
              .map((x) => (Array.isArray(x) ? x[0] : x)).join('>'))).slice(0, 40)
        : '?';
    };
    const isB = (m) => {
      let x = m;
      while (x) {
        if (x.userData && x.userData.info && x.userData.info.kind === 'bldg') return true;
        x = x.parent;
      }
      return false;
    };

    const meshes = [];
    S.traverse((o) => {
      if (o.isMesh && o.geometry && o.visible !== false && !kipSet.has(o)
          && !(o.userData && (o.userData.dot || o.userData.flow)) && !isB(o)) {
        o.updateMatrixWorld(true);
        const bb = new THREE.Box3().setFromObject(o);
        if (!bb.isEmpty()) meshes.push({ o, bb });
      }
    });

    const rc = new THREE.Raycaster();
    const dirs = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
    const inside = (pt, m) => {
      let n = 0;
      for (const d of dirs) {
        rc.set(pt, d);
        rc.far = 200;
        const h = rc.intersectObject(m.o, false);
        if (h.length % 2 === 1) n++;
      }
      return n >= 2;
    };

    // трубы — по осям и радиусам: лучи по тонким трубам дают ложные попадания за десятки метров
    const segs = [];
    T.flowObjs.forEach((fo) => {
      const p = T.ptsOf(fo);
      for (let i = 1; i < p.length; i++) segs.push({ fo, a: p[i - 1], b: p[i], r: T.rOf(fo) });
    });
    const d = new THREE.Vector3();
    const q = new THREE.Vector3();
    const inPipe = (pt, s) => {
      d.subVectors(s.b, s.a);
      const L = d.lengthSq() || 1e-9;
      const t = Math.max(0, Math.min(1, q.subVectors(pt, s.a).dot(d) / L));
      return q.copy(s.a).addScaledVector(d, t).distanceTo(pt) < s.r - 0.005;
    };

    const parts = [];
    K.items.forEach((it) => {
      parts.push(it);
      if (it.box) parts.push({ sp: { tag: 'шкафчик ' + it.sp.tag }, g: it.box });
    });
    parts.forEach((it) => {
      const sp = it.sp;
      const hf = sp.fo && sp.fo.f;
      const hostEq = new Set();
      const he = sp.host && sp.host.eq;
      [he, sp.eqf].forEach((t) => {
        if (t && T.byTag[t]) T.byTag[t].forEach((g) => g.traverse((o) => hostEq.add(o)));
      });

      const pts = [];
      it.g.updateMatrixWorld(true);
      it.g.traverse((o) => {
        if (o.isMesh && o.geometry && !o.userData.kipHit) {
          const pa = o.geometry.attributes.position;
          const st = Math.max(1, Math.floor(pa.count / 14));
          for (let i = 0; i < pa.count; i += st) {
            pts.push(new THREE.Vector3().fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld));
          }
        }
      });

      const bad = {};
      pts.forEach((pt) => {
        for (const m of meshes) {
          if (hostEq.has(m.o)) continue;
          if (!m.bb.containsPoint(pt)) continue;
          if (inside(pt, m)) {
            const w = owner(m.o);
            bad[w] = (bad[w] || 0) + 1;
            break;
          }
        }
        const s = segs.find((x) => x.fo !== sp.fo && !(hf && hf.code && x.fo.f.code === hf.code) && inPipe(pt, x));
        if (s) {
          const w = ('труба ' + (s.fo.f.code || s.fo.f.s)).slice(0, 40);
          bad[w] = (bad[w] || 0) + 1;
        }
      });
      if (Object.keys(bad).length) out.push([sp.tag, bad]);

      const B = new THREE.Box3().setFromObject(it.g).expandByScalar(-0.02);
      parts.forEach((j) => {
        if (j === it || j.sp.tag < sp.tag) return;
        const C = new THREE.Box3().setFromObject(j.g).expandByScalar(-0.02);
        if (B.intersectsBox(C)) out.push([sp.tag, { ['прибор ' + j.sp.tag]: 1 }]);
      });
    });
    return out;
  },
  extract: (r) => r.map((x) => `${x[0]}  ${JSON.stringify(x[1])}`),
};
