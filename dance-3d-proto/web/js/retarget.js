// Перенос движений по точкам контракта на гуманоидный риг (таблица — js/rig.js).
// Способ: для каждой кости берём «рамку» (главное направление + поперечное) в позе покоя модели и ту же рамку
// из данных; поворот рамки покоя в рамку данных применяем к мировому повороту кости в покое,
// затем переводим в локальный поворот относительно родителя. Для рук и ног поперечное направление — ось шарнира
// (локоть/колено), поэтому плечо и предплечье лежат в одной плоскости сгиба и не скручиваются.
import * as THREE from '../vendor/three.module.js';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const normKey = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const DEG = Math.PI / 180;
export const LIMITS = { headYaw: 80, headPitch: 60, handTwist: 90, handTwistStep: 45 }; // градусы
// макушка, если в модели нет кости-конца: голова + вверх × (это число × расстояние шея→голова модели); подобрано по Xbot
const HEAD_TOP_RATIO = 1.84;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Поворот рамки: x — главное направление, z — по подсказке (перпендикулярно x), y = z × x. */
function frameXZ(prim, zHint, out) {
  _x.copy(prim); if (_x.lengthSq() < 1e-12) return null; _x.normalize();
  _y.crossVectors(zHint, _x); if (_y.lengthSq() < 1e-12) return null; _y.normalize();
  _z.crossVectors(_x, _y);
  _m.makeBasis(_x, _y, _z); return out.setFromRotationMatrix(_m);
}
const frameXS = (prim, side, out) => frameXZ(prim, new THREE.Vector3().crossVectors(prim, side), out);
const perp = (v, axis) => { const a = axis.clone().normalize(); return v.clone().sub(a.multiplyScalar(v.dot(a))); };

export class Rig {
  /** gltfScene — сцена из GLTFLoader; def — строка RIGS; помещается в this.root (масштаб = рост танцора). */
  constructor(gltfScene, def) {
    this.def = def; this.model = gltfScene; this.root = new THREE.Group(); this.root.add(gltfScene);
    this.root.updateMatrixWorld(true);
    const all = []; gltfScene.traverse(o => all.push(o));
    const find = (name) => {
      const k = normKey(name);
      let hit = all.find(o => normKey(o.name) === k);
      if (!hit) hit = all.filter(o => normKey(o.name).endsWith(k)).sort((a, b) => a.name.length - b.name.length)[0];
      return hit || null;
    };
    this.missing = [];
    this.rows = def.bones.map((r, i) => {
      const obj = find(r.bone); if (!obj) this.missing.push(r.bone);
      return { ...r, i, obj, restLocal: obj ? obj.quaternion.clone() : null, restWorld: obj ? obj.getWorldQuaternion(new THREE.Quaternion()) : null };
    }).filter(r => r.obj);
    for (const r of this.rows) r.isDriven = !!r.drive;
    // точки контракта на модели в покое (мировые, масштаб 1)
    this.rest = {};
    for (const r of this.rows) if (r.at) this.rest[r.at] = r.obj.getWorldPosition(new THREE.Vector3());
    if (!this.rest.head && this.rest.neck && this.rest.thorax)
      this.rest.head = this.rest.neck.clone().add(UP.clone().multiplyScalar(HEAD_TOP_RATIO * this.rest.neck.distanceTo(this.rest.thorax)));
    const need = ['pelvis', 'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle', 'spine', 'thorax', 'neck', 'head', 'l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist'];
    const lack = need.filter(n => !this.rest[n]); if (lack.length) throw new Error('В таблице рига нет точек: ' + lack.join(', '));
    const R = this.rest;
    this.fwd0 = new THREE.Vector3().crossVectors(R.l_hip.clone().sub(R.r_hip), UP).normalize(); // куда смотрит модель
    this.height0 = Rig.height(Object.fromEntries(Object.entries(R).map(([k, v]) => [k, v.toArray()])), R.l_ankle.y);
    this.ankle0 = [R.l_ankle.y, R.r_ankle.y];
    this.toe0 = [R.l_toe ? R.l_toe.y : R.l_ankle.y, R.r_toe ? R.r_toe.y : R.r_ankle.y];
    // «данные покоя» в том же виде, что кадр из контракта: те же формулы дают рамки покоя
    const P = Object.fromEntries(Object.entries(R).map(([k, v]) => [k, v.toArray()]));
    const restHands = ['l', 'r'].map(s => R[s + '_knuckle'] ? { mid: P[s + '_knuckle'], tip: P[s + '_knuckle'],
      side: R[s + '_knuckle'].clone().add(R[s + '_pinky'].clone().sub(R[s + '_index'])).toArray() } : null);
    const restFeet = ['l', 'r'].map(s => R[s + '_toe'] ? { heel: [R[s + '_ankle'].x, 0, R[s + '_ankle'].z], toe: [R[s + '_toe'].x, 0, R[s + '_toe'].z] } : null);
    this.restFrame = { pts: P, headF: this.fwd0.toArray(), headU: [0, 1, 0], hands: restHands, feet: restFeet, contact: [true, true] };
    // ближайший управляемый предок (для запасного направления сгиба)
    for (const r of this.rows) {
      let o = r.obj.parent; r.parentRow = null;
      while (o && !r.parentRow) { r.parentRow = this.rows.find(x => x.obj === o && x.isDriven) || null; o = o.parent; }
    }
    this.hips = this.rows.find(r => r.drive && r.drive.root);
    // грудь — опора для ограничения поворота головы; ось предплечья в покое — для ограничения скрутки кисти
    this.chest = [...this.rows].reverse().find(r => r.drive && r.drive.frame && r.drive.frame[1] === 'thorax') || this.hips;
    for (const r of this.rows) if (r.drive && r.drive.hand !== undefined) {
      const c = r.drive.hand === 0 ? 'l' : 'r'; r.twistAxis = R[c + '_wrist'].clone().sub(R[c + '_elbow']).normalize(); r.lastTwist = null; }
    this.lastF = null;
    this.restCache = new Map(); this.memo = new Map(); this.off = 0; this.scale = 1;
    const byAt = n => (this.rows.find(r => r.at === n) || {}).obj || null;
    this.footObj = [[byAt('l_ankle'), byAt('l_toe')], [byAt('r_ankle'), byAt('r_toe')]];
    // мировой поворот самого верхнего объекта (сцена glb) — постоянный
    this.restQ(); // заполнить кэш рамок покоя
  }

  /** «Рост» по цепочке: нога + туловище + шея + голова + щиколотка над полом. */
  static height(p, ankleY) {
    const d = (a, b) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1], p[a][2] - p[b][2]);
    const leg = (d('l_hip', 'l_knee') + d('l_knee', 'l_ankle') + d('r_hip', 'r_knee') + d('r_knee', 'r_ankle')) / 2;
    return leg + d('pelvis', 'spine') + d('spine', 'thorax') + d('thorax', 'neck') + d('neck', 'head') + ankleY;
  }

  restQ() { for (const r of this.rows) if (r.drive) this.frameOf(r, this.restFrame, true); }

  /** Рамка кости по кадру fr. rest=true — по позе покоя (кэш по варианту). Возвращает {q, variant} или null. */
  frameOf(r, fr, rest = false) {
    const d = r.drive, p = n => V(fr.pts[n]); const q = new THREE.Quaternion();
    let variant = 'main', ok = null;
    if (d.root) ok = frameXS(p('l_hip').sub(p('r_hip')), p('spine').sub(p('pelvis')), q);
    else if (d.frame) {
      const s = d.side; let side = p(s[1]).sub(p(s[0])); if (s.length === 4) side.add(p(s[3]).sub(p(s[2])));
      ok = frameXS(p(d.frame[1]).sub(p(d.frame[0])), side, q);
    } else if (d.head) {
      if (fr.headU && fr.headF) {   // x = вверх головы, z ≈ куда смотрит лицо
        let u = V(fr.headU), f = V(fr.headF);
        const dc = !rest && this.delta.get(this.chest);
        if (dc) { // ограничение относительно груди: рысканье ±headYaw, наклон ±headPitch
          const inv = dc.clone().invert(); const fl = f.clone().applyQuaternion(inv).normalize(), ul = u.clone().applyQuaternion(inv);
          const side = new THREE.Vector3().crossVectors(UP, this.fwd0).normalize();
          let yaw = Math.atan2(fl.dot(side), fl.dot(this.fwd0)), pitch = Math.asin(Math.max(-1, Math.min(1, fl.dot(UP))));
          const Y = LIMITS.headYaw * DEG, Pm = LIMITS.headPitch * DEG;
          if (Math.abs(yaw) > Y || Math.abs(pitch) > Pm) {
            yaw = Math.max(-Y, Math.min(Y, yaw)); pitch = Math.max(-Pm, Math.min(Pm, pitch));
            const fc = this.fwd0.clone().multiplyScalar(Math.cos(yaw)).addScaledVector(side, Math.sin(yaw)).multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch));
            let uc = perp(ul, fc); if (uc.lengthSq() < 1e-6) uc = perp(UP, fc);
            f = fc.applyQuaternion(dc); u = uc.normalize().applyQuaternion(dc); this.headClamped++;
          }
        }
        ok = frameXZ(u, f, q);
      }
      else { variant = 'nohead'; ok = frameXS(p('head').sub(p('neck')), p('l_shoulder').sub(p('r_shoulder')), q); }
    } else if (d.limb) {
      const [a, b, c] = d.limb.map(p); const u = b.clone().sub(a), f = c.clone().sub(b);
      const bendData = perp(f, u); const sinA = bendData.length() / Math.max(f.length(), 1e-9);
      let bend;
      if (rest) {
        const want = this.fwd0.clone().multiplyScalar(d.bend === 'back' ? -1 : 1);
        bend = sinA > 0.17 ? bendData.normalize() : perp(want, u).normalize();
        r.bend0 = bend.clone();
      } else {
        // запасное направление сгиба: для ноги — назад от носка стопы, иначе — как в покое, повёрнутое вместе с родителем
        let fb = null; const ft = d.foot !== undefined ? fr.feet[d.foot] : null;
        if (ft && d.bend === 'back') fb = V(ft.heel).sub(V(ft.toe));
        if (!fb || perp(fb, u).lengthSq() < 1e-8) {
          const pr = r.parentRow, dq = pr && this.delta.get(pr) || new THREE.Quaternion();
          const restRow = this.rows.find(x => x.drive && x.drive.limb && x.drive.limb[0] === d.limb[0] && x.drive.part === 1);
          fb = restRow.bend0.clone().applyQuaternion(dq);
        }
        fb = perp(fb, u).normalize(); const w = smooth(0.10, 0.35, sinA);
        bend = fb.multiplyScalar(1 - w).add(bendData.normalize().multiplyScalar(w));
        if (bend.lengthSq() < 1e-6) bend = bendData.normalize(); bend = perp(bend, u).normalize();
      }
      const n = new THREE.Vector3().crossVectors(u, bend);
      ok = frameXZ(d.part === 1 ? u : f, n, q);
    } else if (d.hand !== undefined) {
      const h = fr.hands[d.hand]; if (!h) return null;
      const w = p(d.hand === 0 ? 'l_wrist' : 'r_wrist');
      ok = frameXS(V(h.tip).sub(w), V(h.side).sub(V(h.mid)), q);
    } else if (d.foot !== undefined) {
      const ft = fr.feet[d.foot]; if (!ft) return null;
      ok = frameXS(V(ft.toe).sub(V(ft.heel)), UP, q);   // без крена: по пятке и носку крен стопы не виден
    }
    if (!ok) return null;
    if (rest) this.restCache.set(r.i + ':' + variant, q.clone());
    return { q, variant };
  }

  /** Скрутка кисти вокруг оси предплечья: не больше ±handTwist, скачок больше 90° за кадр — не больше handTwistStep за кадр. */
  limitTwist(r, dFore, dHand, consecutive) {
    const rel = dFore.clone().invert().multiply(dHand); if (rel.w < 0) { rel.x *= -1; rel.y *= -1; rel.z *= -1; rel.w *= -1; }
    const a = r.twistAxis, proj = rel.x * a.x + rel.y * a.y + rel.z * a.z;
    const tw = new THREE.Quaternion(a.x * proj, a.y * proj, a.z * proj, rel.w); if (tw.lengthSq() < 1e-12) return dHand; tw.normalize();
    const swing = rel.clone().multiply(tw.clone().invert());
    let ang = 2 * Math.atan2(proj, rel.w); if (ang > Math.PI) ang -= 2 * Math.PI;
    const lim = LIMITS.handTwist * DEG; ang = Math.max(-lim, Math.min(lim, ang));
    if (consecutive && r.lastTwist !== null && Math.abs(ang - r.lastTwist) > Math.PI / 2) {
      const st = LIMITS.handTwistStep * DEG; ang = r.lastTwist + Math.sign(ang - r.lastTwist) * st; }
    r.lastTwist = ang;
    return dFore.clone().multiply(swing.multiply(new THREE.Quaternion().setFromAxisAngle(a, ang)));
  }

  /** Освободить память модели (геометрии, материалы, скелеты). */
  dispose() {
    this.root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      for (const m of [].concat(o.material || [])) { for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); }
      if (o.isSkinnedMesh && o.skeleton && o.skeleton.dispose) o.skeleton.dispose();
    });
    if (this.root.parent) this.root.parent.remove(this.root);
  }

  worldQ(o) {
    if (this.memo.has(o)) return this.memo.get(o);
    const q = o === this.root || !o.parent ? o.getWorldQuaternion(new THREE.Quaternion()) : this.worldQ(o.parent).clone().multiply(o.quaternion);
    this.memo.set(o, q); return q;
  }

  /** Поставить позу кадра fr (frameOf из contract.js) с масштабом k = рост танцора / рост модели. */
  pose(fr, k, f = null) {
    if (!fr) return;
    const consecutive = f !== null && this.lastF !== null && f === this.lastF + 1; this.lastF = f; this.headClamped = 0;
    if (k !== this.scale) { this.scale = k; this.root.scale.setScalar(k); this.root.updateMatrixWorld(true); }
    this.memo.clear(); this.delta = new Map();
    for (const r of this.rows) {
      if (!r.drive) continue;
      const got = this.frameOf(r, fr);
      const rq = got && this.restCache.get(r.i + ':' + got.variant);
      if (!got || !rq) { r.obj.quaternion.copy(r.restLocal); this.memo.delete(r.obj); continue; }
      let dq = got.q.clone().multiply(rq.clone().invert());       // поворот «покой → данные» в мире
      if (r.twistAxis && r.parentRow && this.delta.get(r.parentRow)) dq = this.limitTwist(r, this.delta.get(r.parentRow), dq, consecutive);
      this.delta.set(r, dq);
      const wq = dq.clone().multiply(r.restWorld);                 // мировой поворот кости
      const pq = this.worldQ(r.obj.parent);
      r.obj.quaternion.copy(pq.clone().invert().multiply(wq));
      this.memo.set(r.obj, wq);
    }
    // корень: таз в точку данных, затем ноги на пол
    const hips = this.hips.obj; const W = V(fr.pts.pelvis);
    const setHips = (w) => { hips.position.copy(hips.parent.worldToLocal(w.clone())); this.root.updateMatrixWorld(true); };
    setHips(W);
    const _p = new THREE.Vector3();
    const low = [0, 1].map(s => {
      const [an, toe] = this.footObj[s];
      const a = an.getWorldPosition(_p).y - k * this.ankle0[s];
      const t = toe ? toe.getWorldPosition(_p).y - k * this.toe0[s] : a;
      return Math.min(a, t);
    });
    const onFloor = [0, 1].filter(s => fr.contact[s]);
    if (onFloor.length) this.off = -Math.min(...onFloor.map(s => low[s]));
    this.off = Math.max(this.off, -Math.min(low[0], low[1]));       // никогда не под полом
    setHips(W.add(new THREE.Vector3(0, this.off, 0)));
  }
}