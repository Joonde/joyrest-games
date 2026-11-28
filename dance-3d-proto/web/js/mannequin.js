// Манекен: капсулы прямо по точкам контракта (без рига) — эталон для сравнения точности переноса.
import * as THREE from '../vendor/three.module.js';
const BONES = [['pelvis','r_hip'],['r_hip','r_knee'],['r_knee','r_ankle'],['pelvis','l_hip'],['l_hip','l_knee'],['l_knee','l_ankle'],
  ['pelvis','spine'],['spine','thorax'],['thorax','neck'],['neck','head'],['thorax','l_shoulder'],['l_shoulder','l_elbow'],['l_elbow','l_wrist'],
  ['thorax','r_shoulder'],['r_shoulder','r_elbow'],['r_elbow','r_wrist']];
const cyl = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true), sph = new THREE.SphereGeometry(1, 12, 8);
const Y = new THREE.Vector3(0, 1, 0);

export class Mannequin {
  constructor(colorL = 0x40e0ff, colorR = 0xff5a8a) {
    this.group = new THREE.Group();
    this.mat = new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.6, transparent: true, opacity: 0.85 });
    this.matL = this.mat.clone(); this.matL.color.set(colorL); this.matR = this.mat.clone(); this.matR.color.set(colorR);
    const pick = (a, b) => (a + b).includes('l_') ? this.matL : (a + b).includes('r_') ? this.matR : this.mat;
    this.segs = BONES.map(([a, b]) => { const m = new THREE.Mesh(cyl, pick(a, b)); this.group.add(m); return { a, b, m, r: a.includes('knee') || a.includes('hip') ? 0.045 : 0.035 }; });
    this.extra = []; // кисти и стопы: [точка, точка]
    for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(cyl, i % 2 ? this.matR : this.matL); this.group.add(m); this.extra.push(m); }
    this.joints = {}; const names = new Set(BONES.flat());
    for (const n of names) { const m = new THREE.Mesh(sph, pick(n, '')); this.group.add(m); this.joints[n] = m; }
    this.joints.head.scale.setScalar(0.1);
    this.mats = [this.mat, this.matL, this.matR];
  }
  /** overlay: рисовать поверх модели (без теста глубины) */
  setAlpha(a) { this.alpha = a; for (const m of this.mats) { m.opacity = (this.base || 1) * a; m.transparent = m.opacity < 1; m.depthWrite = m.opacity >= 1; } }
  dispose() { for (const m of this.mats) m.dispose(); if (this.group.parent) this.group.parent.remove(this.group); }
  setOverlay(on) { this.base = on ? 0.7 : 1; for (const m of this.mats) m.depthTest = !on; this.setAlpha(this.alpha === undefined ? 1 : this.alpha); this.group.renderOrder = on ? 10 : 0;
    this.group.traverse(o => { o.renderOrder = on ? 10 : 0; }); }
  setNeon(on, c1, c2) {
    for (const [m, c] of [[this.mat, c1], [this.matL, c2], [this.matR, c1]]) {
      m.emissive.set(on ? c : 0x000000); m.emissiveIntensity = on ? 0.9 : 0; m.color.set(on ? 0x111111 : (m === this.mat ? 0xdddddd : m === this.matL ? 0x40e0ff : 0xff5a8a));
    }
  }
  place(m, a, b, r) {
    const d = new THREE.Vector3().subVectors(b, a), L = d.length(); if (!(L > 1e-6)) { m.visible = false; return; }
    m.visible = true; m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(Y, d.divideScalar(L)); m.scale.set(r, L, r);
  }
  update(fr) {
    if (!fr) return;
    const P = {}; for (const [n, v] of Object.entries(fr.pts)) P[n] = new THREE.Vector3(v[0], Math.max(0, v[1]), v[2]);
    // точка 10 в данных — продолжение линии плечи→центр головы, а не макушка; макушку ставим по head_up (как у модели)
    if (fr.headU) { const L = P.head.distanceTo(P.neck); P.head = P.neck.clone().addScaledVector(new THREE.Vector3(...fr.headU).normalize(), L); }
    for (const s of this.segs) this.place(s.m, P[s.a], P[s.b], s.r);
    for (const [n, m] of Object.entries(this.joints)) { m.position.copy(P[n]); if (n !== 'head') m.scale.setScalar(0.045); }
    const V = a => new THREE.Vector3(a[0], Math.max(0, a[1]), a[2]);
    [0, 1].forEach(s => {
      const h = fr.hands[s], f = fr.feet[s];
      if (h) this.place(this.extra[s], P[s ? 'r_wrist' : 'l_wrist'], V(h.tip), 0.025); else this.extra[s].visible = false;
      if (f) this.place(this.extra[2 + s], V(f.heel), V(f.toe), 0.03); else this.extra[2 + s].visible = false;
    });
  }
}