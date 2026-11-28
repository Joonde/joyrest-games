// Чтение данных по общему контракту (data/<танец>.json) и синтетический танец в том же формате.
export const JOINTS = ['pelvis','r_hip','r_knee','r_ankle','l_hip','l_knee','l_ankle','spine','thorax','neck','head',
  'l_shoulder','l_elbow','l_wrist','r_shoulder','r_elbow','r_wrist'];
const MISS = -32768;

function b64bytes(s) {
  const bin = atob(s); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function i16(s, scale) { // Int16 LE -> Float32 (пропуск -> NaN)
  const u = b64bytes(s); const dv = new DataView(u.buffer); const n = u.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const v = dv.getInt16(i * 2, true); out[i] = v === MISS ? NaN : v * scale; }
  return out;
}

/** Разбор JSON контракта. Возвращает Dance: типизированные массивы + индекс «последний достоверный кадр». */
export function decodeDance(j) {
  const F = j.frames, P = j.people;
  // порядок точек — по именам из файла, в наш внутренний порядок JOINTS
  const src = j.joints || JOINTS; const map = JOINTS.map(n => src.indexOf(n));
  if (map.some(i => i < 0)) throw new Error('В данных нет точек: ' + JOINTS.filter((n, k) => map[k] < 0).join(', '));
  const raw = i16(j.pos, 0.001); const J = src.length;
  if (raw.length !== F * P * J * 3) throw new Error(`pos: ждали ${F * P * J * 3} чисел, пришло ${raw.length}`);
  const pos = new Float32Array(F * P * 17 * 3);
  for (let f = 0; f < F; f++) for (let p = 0; p < P; p++) for (let k = 0; k < 17; k++) for (let c = 0; c < 3; c++)
    pos[((f * P + p) * 17 + k) * 3 + c] = raw[((f * P + p) * J + map[k]) * 3 + c];
  const ok = j.ok ? b64bytes(j.ok) : new Uint8Array(F * P).fill(1);
  const contact = j.contact ? b64bytes(j.contact) : null;
  const head = j.head ? i16(j.head, 1e-4) : null;
  const hands = j.hands ? i16(j.hands, 0.001) : null;
  const feet = j.feet ? i16(j.feet, 0.001) : null;
  // кадр пригоден для позы, если все 17 точек есть; ok=0 — точки есть, но недостоверны (держим прошлую позу)
  const good = new Uint8Array(F * P);
  for (let i = 0; i < F * P; i++) {
    let all = true; for (let k = 0; k < 51; k++) if (!(pos[i * 51 + k] === pos[i * 51 + k])) { all = false; break; }
    good[i] = all && ok[i] ? 1 : 0;
  }
  const last = new Int32Array(F * P); // последний пригодный кадр <= f (или -1)
  for (let p = 0; p < P; p++) { let l = -1; for (let f = 0; f < F; f++) { if (good[f * P + p]) l = f; last[f * P + p] = l; } }
  // первый пригодный, чтобы и начало ролика было с позой
  for (let p = 0; p < P; p++) { let first = -1; for (let f = 0; f < F; f++) if (good[f * P + p]) { first = f; break; }
    for (let f = 0; f < F && last[f * P + p] < 0; f++) last[f * P + p] = first; }
  const D = { name: j.dance, fps: j.fps, frames: F, people: P, start: j.start || 0, pos, ok, good, last, contact, head, hands, feet,
    notes: j.notes || '' };
  prepareVisibility(D);
  return D;
}

// ---------- видимость и плавность (считается заранее — одинаково при проигрывании и перемотке) ----------
export const VIS = { holdS: 0.5, fadeS: 0.3, catchS: 0.25, nearM: 0.35 };
/** D.alpha [F*P] — прозрачность танцора; D.from/D.w — догоняние после ok=0: поза = from → текущая с весом w. */
function prepareVisibility(D) {
  const F = D.frames, P = D.people, fps = D.fps;
  const hold = Math.round(VIS.holdS * fps), fade = Math.max(1, Math.round(VIS.fadeS * fps)), cat = Math.max(1, Math.round(VIS.catchS * fps));
  const alpha = new Float32Array(F * P).fill(1), from = new Int32Array(F * P).fill(-1), w = new Float32Array(F * P).fill(1);
  const sm = x => x * x * (3 - 2 * x);
  for (let p = 0; p < P; p++) {
    for (let f = 0; f < F;) {
      if (D.good[f * P + p]) { f++; continue; }
      let e = f; while (e + 1 < F && !D.good[(e + 1) * P + p]) e++;
      const len = e - f + 1; let aEnd = 1;
      if (len > hold) for (let t = 0; t < len; t++) { const a = t < hold ? 1 : Math.max(0, 1 - (t - hold + 1) / fade); alpha[(f + t) * P + p] = a; aEnd = a; }
      const src = D.last[e * P + p];               // поза, которую держали
      for (let k = 0; k < Math.max(cat, fade) && e + 1 + k < F; k++) {
        const g = e + 1 + k; if (!D.good[g * P + p]) break;
        if (aEnd < 1) alpha[g * P + p] = Math.min(1, aEnd + (k + 1) / fade);
        // догоняем, только если танцор был виден (погасший появляется сразу в текущей позе)
        if (k < cat && f > 0 && src >= 0 && aEnd > 0) { from[g * P + p] = src; w[g * P + p] = sm((k + 1) / cat); }
      }
      f = e + 1;
    }
  }
  // танцоры не проходят друг через друга: если тазы ближе VIS.nearM — гасим более «неуверенного»
  // (ok=0, затем — кто сильнее прыгнул за ±3 кадра). Гаснет заранее и появляется плавно (fadeS).
  D.hiddenNear = 0;
  if (P > 1) {
    const pel = (f, p) => {   // таз так, как его покажут (с догонянием)
      const at = fi => { const i = (fi < 0 ? f : fi) * P + p; return [D.pos[i * 51], D.pos[i * 51 + 2]]; };
      const cur = at(D.last[f * P + p]), src = from[f * P + p], ww = w[f * P + p];
      if (src < 0 || ww >= 1) return cur; const a = at(src); return [a[0] + (cur[0] - a[0]) * ww, a[1] + (cur[1] - a[1]) * ww]; };
    const jump = (f, p) => { let m = 0; for (let g = Math.max(1, f - 3); g <= Math.min(F - 1, f + 3); g++) {
      const a = (g * P + p) * 51, b = ((g - 1) * P + p) * 51; const d = Math.hypot(D.pos[a] - D.pos[b], D.pos[a + 1] - D.pos[b + 1], D.pos[a + 2] - D.pos[b + 2]);
      if (d === d) m = Math.max(m, d); } return m; };
    const hid = new Uint8Array(F * P);
    for (let f = 0; f < F; f++) for (let p = 0; p < P; p++) for (let q = p + 1; q < P; q++) {
      if (alpha[f * P + p] <= 0 || alpha[f * P + q] <= 0 || hid[f * P + p] || hid[f * P + q]) continue;
      const a = pel(f, p), b = pel(f, q); if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= VIS.nearM) continue;
      const bad = x => (D.ok[f * P + x] ? 0 : 10) + jump(f, x);
      hid[f * P + (bad(p) >= bad(q) ? p : q)] = 1; D.hiddenNear++;
    }
    for (let p = 0; p < P; p++) {           // расстояние (в кадрах) до ближайшего скрытого кадра → плавное гашение
      const dist = new Float32Array(F).fill(1e9);
      for (let f = 0, last = -1e9; f < F; f++) { if (hid[f * P + p]) last = f; dist[f] = f - last; }
      for (let f = F - 1, next = 1e9; f >= 0; f--) { if (hid[f * P + p]) next = f; dist[f] = Math.min(dist[f], next - f); }
      for (let f = 0; f < F; f++) alpha[f * P + p] = Math.min(alpha[f * P + p], Math.min(1, dist[f] / fade));
    }
  }
  D.alpha = alpha; D.from = from; D.w = w;
}

const v3 = (a, o) => [a[o], a[o + 1], a[o + 2]];
/** Кадр f танцора p: точки по имени (метры), признаки, alpha (прозрачность). Плавно догоняет позу после ok=0. */
export function frameOf(D, f, p) {
  const fi = D.last[f * D.people + p]; if (fi < 0) return null;
  const out = rawFrame(D, fi, p); out.held = fi !== f; out.okRaw = D.ok[f * D.people + p]; out.alpha = D.alpha[f * D.people + p];
  const src = D.from[f * D.people + p], w = D.w[f * D.people + p];
  if (src >= 0 && w < 1) blend(rawFrame(D, src, p), out, w);
  return out;
}
const lerp3 = (a, b, w) => (a && b ? [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w] : b);
function blend(A, B, w) {           // B := A→B с весом w (точки, голова, кисти, стопы)
  for (const k in B.pts) B.pts[k] = lerp3(A.pts[k], B.pts[k], w);
  B.headF = lerp3(A.headF, B.headF, w); B.headU = lerp3(A.headU, B.headU, w);
  for (const s of [0, 1]) {
    if (A.hands[s] && B.hands[s]) for (const k of ['mid', 'tip', 'side']) B.hands[s][k] = lerp3(A.hands[s][k], B.hands[s][k], w);
    if (A.feet[s] && B.feet[s]) for (const k of ['heel', 'toe']) B.feet[s][k] = lerp3(A.feet[s][k], B.feet[s][k], w);
  }
}
function rawFrame(D, fi, p) {
  const i = fi * D.people + p; const pts = {};
  for (let k = 0; k < 17; k++) pts[JOINTS[k]] = v3(D.pos, (i * 17 + k) * 3);
  const fin = a => a.every(Number.isFinite);
  const out = { frame: fi, held: false, okRaw: 1, alpha: 1, pts, contact: [true, true], headF: null, headU: null, hands: [null, null], feet: [null, null] };
  if (D.contact) out.contact = [!!D.contact[i * 2], !!D.contact[i * 2 + 1]];
  if (D.head) { const f3 = v3(D.head, i * 6), u3 = v3(D.head, i * 6 + 3); if (fin(f3) && fin(u3)) { out.headF = f3; out.headU = u3; } }
  if (D.hands) for (let s = 0; s < 2; s++) { const o = (i * 2 + s) * 9; const h = [v3(D.hands, o), v3(D.hands, o + 3), v3(D.hands, o + 6)];
    if (h.every(fin)) out.hands[s] = { mid: h[0], tip: h[1], side: h[2] }; }
  if (D.feet) for (let s = 0; s < 2; s++) { const o = (i * 2 + s) * 6; const h = [v3(D.feet, o), v3(D.feet, o + 3)];
    if (h.every(fin)) out.feet[s] = { heel: h[0], toe: h[1] }; }
  return out;
}

// ---------- синтетический танец в формате контракта (для отладки без данных) ----------
function enc16(arr, scale) {
  const u = new Uint8Array(arr.length * 2); const dv = new DataView(u.buffer);
  arr.forEach((v, i) => dv.setInt16(i * 2, Number.isFinite(v) ? Math.max(-32767, Math.min(32767, Math.round(v * scale))) : MISS, true));
  return b64u(u);
}
function b64u(u) { let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }

/** people танцоров, seconds секунд: машут руками со сгибом локтя, поворачиваются, приседают, шагают. */
export function syntheticJSON(people = 1, seconds = 12, fps = 30) {
  const F = Math.round(seconds * fps); const pos = [], ok = [], contact = [], head = [], hands = [], feet = [];
  const rotY = (v, a) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const norm = a => mul(a, 1 / Math.hypot(...a));
  for (let f = 0; f < F; f++) for (let p = 0; p < people; p++) {
    const t = f / fps + p * 0.7, x0 = (p - (people - 1) / 2) * 1.1;
    const yaw = 0.9 * Math.sin(t * 0.5), squat = 0.06 * (1 - Math.cos(t * 2.4));
    const L = k => rotY(k, yaw);
    const pel = [x0 + 0.15 * Math.sin(t * 0.8), 0.95 - squat, 0.1 * Math.sin(t * 0.4)];
    const P = r => add(pel, L(r));
    const kneeF = squat * 1.4;
    const pts = {
      pelvis: pel, r_hip: P([-0.1, 0, 0]), l_hip: P([0.1, 0, 0]),
      r_knee: P([-0.11, -0.43 + squat * 0.3, kneeF]), l_knee: P([0.11, -0.43 + squat * 0.3, kneeF]),
      spine: P([0, 0.25, 0]), thorax: P([0, 0.5, 0]), neck: P([0, 0.62, 0.04]), head: P([0, 0.8, 0]),
      r_shoulder: P([-0.18, 0.48, 0]), l_shoulder: P([0.18, 0.48, 0]) };
    pts.r_ankle = [pts.r_knee[0], 0.08, pts.r_knee[2] - kneeF]; pts.l_ankle = [pts.l_knee[0], 0.08, pts.l_knee[2] - kneeF];
    // руки: левая машет над головой (локоть гнётся), правая — вперёд-вбок с переменным сгибом
    const aL = 1.2 + 0.9 * Math.sin(t * 2), bendL = 0.3 + 0.9 * (0.5 + 0.5 * Math.sin(t * 3));
    const uL = L([Math.cos(Math.PI / 2 - aL) * 1, Math.sin(-Math.PI / 2 + aL), 0.25]);
    pts.l_elbow = add(pts.l_shoulder, mul(norm(uL), 0.28));
    const fL = L([Math.sin(aL - bendL) * 0.6, -Math.cos(aL + bendL) * 0.8 + 0.2, 0.5 * Math.sin(bendL)]);
    pts.l_wrist = add(pts.l_elbow, mul(norm(fL), 0.26));
    const bendR = 0.2 + 1.3 * (0.5 + 0.5 * Math.sin(t * 1.7 + 1));
    const uR = L([-0.5, -0.6 + 0.5 * Math.sin(t * 1.3), 0.6]);
    pts.r_elbow = add(pts.r_shoulder, mul(norm(uR), 0.28));
    const fR = L([-0.3 * Math.cos(bendR), 0.9 * Math.sin(bendR) - 0.4, 0.7]);
    pts.r_wrist = add(pts.r_elbow, mul(norm(fR), 0.26));
    for (const n of JOINTS) pos.push(...pts[n]);
    ok.push(1); contact.push(1, 1);
    head.push(...L([0, -0.1, 1]), ...L([0, 1, 0.1]));
    for (const s of ['l', 'r']) { const w = pts[s + '_wrist'], e = pts[s + '_elbow']; const d = norm([w[0] - e[0], w[1] - e[1], w[2] - e[2]]);
      const mid = add(w, mul(d, 0.05)), tip = add(w, mul(d, 0.17)); const side = add(mid, mul(norm(L([0, 0, s === 'l' ? -1 : 1])), 0.04));
      hands.push(...mid, ...tip, ...side); }
    for (const s of ['l', 'r']) { const a = pts[s + '_ankle']; const d = L([0, 0, 1]); feet.push(a[0] - d[0] * 0.05, 0, a[2] - d[2] * 0.05, a[0] + d[0] * 0.2, 0, a[2] + d[2] * 0.2); }
  }
  return { dance: 'synthetic', fps, frames: F, people, start: 0, joints: JOINTS, units: 'm',
    pos: enc16(pos, 1000), ok: b64u(Uint8Array.from(ok)), contact: b64u(Uint8Array.from(contact)), head: enc16(head, 1e4),
    hands: enc16(hands, 1000), feet: enc16(feet, 1000), notes: 'синтетика для отладки' };
}