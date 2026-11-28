// Макет «3D-танцор повторяет танец»: данные по контракту → риг-модель (и/или манекен), неон, синхронно с видео.
import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from './vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/jsm/postprocessing/UnrealBloomPass.js';
import { decodeDance, frameOf, syntheticJSON } from './js/contract.js';
import { RIGS } from './js/rig.js';
import { Rig } from './js/retarget.js';
import { Mannequin } from './js/mannequin.js';
import { NeonSkin, PALETTE } from './js/neon.js';

const DANCES = {
  // window — окно показа, с от начала ролика (в bailar 0–22 с заставка меню и выход танцора, 182–213 с финальные титры)
  'bailar-short': { title: 'bailar 20–35 с', url: '../data/bailar-short.json', video: '../src/video/bailar.mp4', genders: 'm', window: [21, 182] },
  'bailar': { title: 'bailar 22–182 с', url: '../data/bailar.json', video: '../src/video/bailar.mp4', genders: 'm', window: [22, 182] },
  'scream': { title: 'scream (4 танцора)', url: '../data/scream.json', video: null, genders: 'mfmf' },
  'synthetic': { title: 'синтетика 1', gen: () => syntheticJSON(1), genders: 'm' },
  'synthetic4': { title: 'синтетика 4', gen: () => syntheticJSON(4), genders: 'mfmf' },
};
const Q = new URLSearchParams(location.search);
const S = { dance: Q.get('dance') || 'bailar', mode: Q.get('mode') || 'model', neon: Q.get('neon') === '1', view: Q.get('view') || 'front',
  video: Q.get('video') || 'side', rig: Q.get('rig') || 'xbot', playing: false };
const $ = id => document.getElementById(id);
const errors = [];
function fail(e) { console.error(e); errors.push(String(e && e.message || e)); const el = $('err'); el.textContent = 'Ошибка: ' + (e && e.message || e); el.style.display = 'block'; }
window.addEventListener('error', e => fail(e.error || e.message));

// ---------- сцена ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.outputEncoding = THREE.sRGBEncoding;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
const hemi = new THREE.HemisphereLight(0xffffff, 0x8090a0, 0.75); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 0.9); sun.position.set(2, 6, 5); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 20 }); scene.add(sun, sun.target);
const floorMat = new THREE.MeshStandardMaterial({ color: 0xd9dde4, roughness: 0.95 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), floorMat); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
let grid = new THREE.GridHelper(20, 40, 0x9aa3b2, 0xb9c0cc); grid.position.y = 0.001; scene.add(grid);
const neonGrid = new THREE.GridHelper(20, 40, 0x4a22a8, 0x160d30); neonGrid.position.y = 0.002; neonGrid.visible = false; scene.add(neonGrid);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 1.0, 0.5, 0.2); composer.addPass(bloom);

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); composer.setSize(w, h);
  camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); dirty = true;
}
new ResizeObserver(resize).observe(stage);

// ---------- модель ----------
const glbCache = new Map(); // адрес файла → ArrayBuffer (несколько танцоров = один скачанный файл)
async function loadRigScene(def) {
  if (!glbCache.has(def.file)) glbCache.set(def.file, fetch(def.file).then(r => { if (!r.ok) throw new Error('Нет модели ' + def.file); return r.arrayBuffer(); }));
  const buf = await glbCache.get(def.file);
  return new Promise((ok, bad) => new GLTFLoader().parse(buf.slice(0), def.file.replace(/[^/]*$/, ''), g => ok(g.scene), bad));
}

// ---------- танец ----------
let D = null, dancers = [], dirty = true, win = [0, 0], loaded = false, center = new THREE.Vector3(), spanX = 1;
const video = $('video');
let clock = { t0: performance.now(), base: 0 }; // время данных (с от начала ролика), когда видео нет

async function loadDance(name) {
  const cfg = DANCES[name] || DANCES.bailar; S.dance = name;
  const j = cfg.gen ? cfg.gen() : await (await fetch(cfg.url)).json();
  D = decodeDance(j);
  for (const d of dancers) { d.rig.dispose(); d.skin.dispose(); d.man.dispose(); scene.remove(d.ring); d.ring.geometry.dispose(); d.ring.material.dispose(); }
  dancers = []; renderer.renderLists.dispose();
  const def = RIGS[S.rig];
  const genders = (Q.get('g') || cfg.genders).split('');
  // центр группы и рост каждого танцора по данным
  let sx = 0, sz = 0, n = 0, minX = 1e9, maxX = -1e9;
  for (let p = 0; p < D.people; p++) {
    const hs = [];
    for (let f = 0; f < D.frames; f += 5) { if (!D.good[f * D.people + p]) continue; const fr = frameOf(D, f, p);
      hs.push(Rig.height(fr.pts, 0.08)); sx += fr.pts.pelvis[0]; sz += fr.pts.pelvis[2]; n++;
      minX = Math.min(minX, fr.pts.pelvis[0]); maxX = Math.max(maxX, fr.pts.pelvis[0]); }
    hs.sort((a, b) => a - b); const H = hs[hs.length >> 1] || 1.7;
    const rig = new Rig(await loadRigScene(def), def);
    if (rig.missing.length) console.warn('Нет костей в модели:', rig.missing.join(', '));
    const g = genders[p % genders.length] || 'm';
    const skin = new NeonSkin(rig.model, def.accentMaterials || [], g);
    const man = new Mannequin();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.4, 48), new THREE.MeshBasicMaterial({ color: PALETTE[g].main, transparent: true, opacity: 0.9 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.004; ring.visible = false;
    scene.add(rig.root, man.group, ring);
    dancers.push({ rig, skin, man, ring, g, H, k: H / rig.height0 });
  }
  center.set(sx / Math.max(1, n), 0, sz / Math.max(1, n)); spanX = Math.max(1, maxX - minX);
  // видео
  // видео целиком в память (blob): простой python3 -m http.server не умеет Range, и без этого перемотка не работает
  if (cfg.video) { if (video.dataset.from !== cfg.video) { video.dataset.from = cfg.video; $('hud').textContent = 'загружаю видео…';
      const blob = await (await fetch(cfg.video)).blob(); if (video.src) URL.revokeObjectURL(video.src); video.src = URL.createObjectURL(blob); } }
  else { video.removeAttribute('src'); video.dataset.from = ''; video.load(); }
  document.body.classList.toggle('novideo', !cfg.video);
  const end = D.start + (D.frames - 1) / D.fps, wnd = cfg.window || [D.start, end];
  win = [Math.max(D.start, wnd[0]), Math.min(end, wnd[1])]; if (win[0] >= win[1]) win = [D.start, end];
  $('seek').min = String(frameAt(win[0])); $('seek').max = String(frameAt(win[1]));
  applyState(); await seek(Q.get('t') && !loaded ? Number(Q.get('t')) : win[0]); loaded = true;
  window.__ready = true;
}

// ---------- время ----------
const hasVideo = () => !!(DANCES[S.dance].video && video.getAttribute('src'));
function nowT() {
  if (hasVideo()) return video.currentTime;
  return S.playing ? clock.base + (performance.now() - clock.t0) / 1000 : clock.base;
}
const frameAt = t => Math.max(0, Math.min(D.frames - 1, Math.round((t - D.start) * D.fps)));
async function seek(t) {
  t = Math.max(win[0], Math.min(win[1], t));
  clock.base = t; clock.t0 = performance.now();
  if (hasVideo()) {
    if (video.readyState < 1) await new Promise(r => video.addEventListener('loadedmetadata', r, { once: true }));
    if (Math.abs(video.currentTime - t) > 1e-3) { const p = new Promise(r => video.addEventListener('seeked', r, { once: true })); video.currentTime = t; await p; }
    if (video.requestVideoFrameCallback) await new Promise(r => { video.requestVideoFrameCallback(() => r()); setTimeout(r, 300); });
  }
  lastFrame = -1; tick(true);
}

// ---------- режимы ----------
function applyState() {
  for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === S.mode);
  for (const b of document.querySelectorAll('[data-view]')) b.classList.toggle('on', b.dataset.view === S.view);
  for (const b of document.querySelectorAll('[data-video]')) { b.classList.toggle('on', b.dataset.video === S.video); b.disabled = !DANCES[S.dance].video; b.style.opacity = b.disabled ? 0.4 : 1; }
  $('neon').classList.toggle('on', S.neon);
  const vmode = DANCES[S.dance].video ? S.video : 'off';
  document.body.className = 'v-' + vmode;
  showModel = S.mode !== 'mannequin'; showMan = S.mode !== 'model';
  for (const d of dancers) {
    d.rig.root.visible = showModel; d.man.group.visible = showMan;
    d.skin.setNeon(S.neon); d.man.setOverlay(S.mode === 'both'); d.man.setNeon(S.neon, PALETTE[d.g].main, PALETTE[d.g].accent);
    d.ring.visible = S.neon;
  }
  scene.background = new THREE.Color(S.neon ? 0x05030c : 0xeef1f5);
  scene.fog = S.neon ? new THREE.Fog(0x05030c, 8, 22) : new THREE.Fog(0xeef1f5, 12, 30);
  floorMat.color.set(S.neon ? 0x07060f : 0xd9dde4); grid.visible = !S.neon; neonGrid.visible = S.neon;
  hemi.intensity = S.neon ? 0.25 : 0.75; sun.intensity = S.neon ? 0.25 : 0.9;
  $('tag3d').textContent = (S.mode === 'model' ? 'Модель' : S.mode === 'mannequin' ? 'Манекен' : 'Модель + манекен') + (S.neon ? ' · неон' : '') + ' · ' + RIGS[S.rig].title;
  const u = new URL(location.href); for (const k of ['dance', 'mode', 'view', 'video']) u.searchParams.set(k, S[k]); u.searchParams.set('neon', S.neon ? '1' : '0');
  history.replaceState(null, '', u); resize(); dirty = true;
}

function placeCamera(fi) {
  // цель — таз танцора(ов), усреднённый по ±1,5 с (камера ведёт плавно и без истории — одинаково при перемотке)
  const P = D.people; let sx = 0, sz = 0, n = 0;
  if (P === 1) for (let f = Math.max(0, fi - 45); f <= Math.min(D.frames - 1, fi + 45); f += 3) {
    if (!D.good[f]) continue; sx += D.pos[f * 51]; sz += D.pos[f * 51 + 2]; n++; }
  const tx = n ? sx / n : center.x, tz = n ? sz / n : center.z;
  const dist = P > 1 ? Math.max(5.5, spanX * 1.15 + 3.4) : 5.2, ty = P > 1 ? 0.85 : 0.95;
  const a = S.view === '34' ? THREE.MathUtils.degToRad(P > 1 ? 24 : 38) : 0, h = S.view === '34' ? (P > 1 ? 2.3 : 1.9) : 1.3;
  const asp = camera.aspect, d = asp < 1 ? dist / Math.max(0.55, asp) : dist;
  camera.position.set(tx + Math.sin(a) * d, h, tz + Math.cos(a) * d); camera.lookAt(tx, ty, tz);
  sun.position.set(tx + 2, 6, tz + 5); sun.target.position.set(tx, 0, tz);
}

// ---------- кадр ----------
let showModel = true, showMan = false, lastFrame = -1, poseMs = 0, drawMs = 0, fpsN = 0, fpsT = performance.now(), fps = 0;
function poseAll(fi) {
  const t0 = performance.now();
  dancers.forEach((d, p) => { const fr = frameOf(D, fi, p); d.cur = fr; if (!fr) return;
    d.rig.pose(fr, d.k, fi); d.man.update(fr); d.ring.position.set(fr.pts.pelvis[0], 0.004, fr.pts.pelvis[2]);
    // плавное гашение (ok=0 дольше 0,5 с, танцоры слишком близко)
    const a = fr.alpha; d.skin.setOpacity(a); d.man.setAlpha(a); d.ring.material.opacity = 0.9 * a;
    d.rig.model.visible = a > 0.01; d.man.group.visible = showMan && a > 0.01; });
  poseMs = performance.now() - t0;
}
function draw() { const t0 = performance.now(); if (S.neon) composer.render(); else renderer.render(scene, camera); drawMs = performance.now() - t0; }
function tick(force = false) {
  if (!D) return;
  let t = nowT();
  if (S.playing && t >= win[1]) { seek(win[0]); return; }   // по кругу в окне показа
  const fi = frameAt(t);
  if (fi !== lastFrame || dirty || force) {
    lastFrame = fi; dirty = false; poseAll(fi); placeCamera(fi); draw();
    $('seek').value = String(fi);
    const mm = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
    $('time').textContent = mm(t);
    const held = dancers.filter(d => d.cur && d.cur.held).length, weak = dancers.filter(d => d.cur && !d.cur.okRaw).length;
    $('hud').textContent = `${D.name}: кадр ${fi}/${D.frames} · t=${t.toFixed(2)} с · танцоров ${D.people}${weak ? ` · ok=0 у ${weak} (держим прошлую позу)` : ''}\n` +
      `рост: ${dancers.map(d => d.H.toFixed(2) + ' м').join(', ')} · модель ×${dancers.map(d => d.k.toFixed(2)).join(', ')}\n` +
      `перенос ${poseMs.toFixed(1)} мс · отрисовка ${drawMs.toFixed(1)} мс · ${fps} к/с`;
  }
}
function loop() { requestAnimationFrame(loop); fpsN++; const n = performance.now(); if (n - fpsT > 1000) { fps = Math.round(fpsN * 1000 / (n - fpsT)); fpsN = 0; fpsT = n; } if (S.playing || dirty) tick(); }

// ---------- кнопки ----------
const sel = $('dance'); for (const [k, v] of Object.entries(DANCES)) sel.add(new Option(v.title, k)); sel.value = S.dance;
sel.onchange = () => { setPlaying(false); loadDance(sel.value).catch(fail); };
for (const b of document.querySelectorAll('[data-mode]')) b.onclick = () => { S.mode = b.dataset.mode; applyState(); };
for (const b of document.querySelectorAll('[data-view]')) b.onclick = () => { S.view = b.dataset.view; applyState(); };
for (const b of document.querySelectorAll('[data-video]')) b.onclick = () => { S.video = b.dataset.video; applyState(); };
$('neon').onclick = () => { S.neon = !S.neon; applyState(); };
function setPlaying(on) {
  const t = nowT();                      // время ДО смены режима: пауза держит его, плей продолжает с него
  clock.base = t; clock.t0 = performance.now();
  S.playing = on; $('play').textContent = on ? '⏸' : '▶';
  if (hasVideo()) { if (on) video.play().catch(fail); else video.pause(); }
  dirty = true;
}
$('play').onclick = () => setPlaying(!S.playing);
$('seek').oninput = () => seek(D.start + Number($('seek').value) / D.fps);
video.addEventListener('ended', () => { if (S.playing) { seek(win[0]).then(() => video.play()); } });

// ---------- для проверки из playwright ----------
window.app = {
  errors, get state() { return { ...S }; },
  async set(o) { const dance = o.dance && o.dance !== S.dance; Object.assign(S, o); if (dance) await loadDance(S.dance); else applyState(); tick(true); },
  seek: async t => { await seek(t); },
  play: on => setPlaying(on),
  time: () => nowT(), window: () => win.slice(), fr: (f, p) => frameOf(D, f, p), mem: () => ({ ...renderer.info.memory }),
  rig: p => dancers[p || 0].rig, poseAt: f => { poseAll(f); lastFrame = -1; },
  vis: () => ({ hiddenNear: D.hiddenNear, alphaZero: Array.from({ length: D.people }, (_, p) => { let n = 0; for (let f = 0; f < D.frames; f++) if (D.alpha[f * D.people + p] < 0.01) n++; return n; }) }),
  info: () => ({ dance: D && D.name, frames: D && D.frames, people: D && D.people, start: D && D.start, fps: D && D.fps,
    heights: dancers.map(d => d.H), k: dancers.map(d => d.k), modelHeight: dancers[0] && dancers[0].rig.height0, missing: dancers[0] && dancers[0].rig.missing,
    video: { t: video.currentTime, dur: video.duration, ready: video.readyState, w: video.videoWidth } }),
  /** n кадров подряд без ожидания экрана: мс на перенос и на отрисовку → потолок к/с */
  bench(n = 120) {
    let a = 0, b = 0; const f0 = lastFrame; const px = new Uint8Array(4); // readPixels ждёт конца отрисовки на GPU
    for (let i = 0; i < n; i++) { const fi = (f0 + i) % D.frames; let t = performance.now(); poseAll(fi); a += performance.now() - t; placeCamera(fi);
      t = performance.now(); draw(); const gl = renderer.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); b += performance.now() - t; }
    return { poseMs: a / n, drawMs: b / n, fpsCap: Math.round(1000 / ((a + b) / n)) };
  },
  /** мировые точки кости модели (для проверки переноса) */
  bonePts(p = 0) { const d = dancers[p]; const out = {}; for (const r of d.rig.rows) if (r.at) out[r.at] = r.obj.getWorldPosition(new THREE.Vector3()).toArray(); return out; },
  frame: p => dancers[p || 0].cur,
  /** точность переноса: угол (°) между костью модели и отрезком данных, по кадрам с шагом step */
  audit(step = 10) {
    const SEG = { 'плечо Л': ['l_shoulder', 'l_elbow'], 'предпл Л': ['l_elbow', 'l_wrist'], 'плечо П': ['r_shoulder', 'r_elbow'], 'предпл П': ['r_elbow', 'r_wrist'],
      'бедро Л': ['l_hip', 'l_knee'], 'голень Л': ['l_knee', 'l_ankle'], 'бедро П': ['r_hip', 'r_knee'], 'голень П': ['r_knee', 'r_ankle'],
      'таз (линия бёдер)': ['r_hip', 'l_hip'], 'туловище': ['pelvis', 'thorax'], 'плечи': ['r_shoulder', 'l_shoulder'], 'шея-голова': ['neck', 'head'] };
    const acc = {}; for (const k in SEG) acc[k] = [];
    const extra = { 'кисть Л': [], 'кисть П': [], 'стопа Л': [], 'стопа П': [], 'лицо': [] };
    const ang = (a, b) => { const la = Math.hypot(...a), lb = Math.hypot(...b); return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)))) * 180 / Math.PI; };
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const feetY = [];
    for (let f = 0; f < D.frames; f += step) { poseAll(f);
      dancers.forEach((d, p) => { const fr = d.cur; if (!fr || !D.good[f * D.people + p]) return; const B = app.bonePts(p);
        for (const [k, [a, b]] of Object.entries(SEG)) acc[k].push(ang(sub(B[b], B[a]), sub(fr.pts[b], fr.pts[a])));
        [0, 1].forEach(s => { const h = fr.hands[s], ft = fr.feet[s], c = s ? 'r' : 'l';
          if (h && B[c + '_knuckle']) extra[s ? 'кисть П' : 'кисть Л'].push(ang(sub(B[c + '_knuckle'], B[c + '_wrist']), sub(h.tip, fr.pts[c + '_wrist'])));
          if (ft && B[c + '_toe']) { const v = sub(B[c + '_toe'], B[c + '_ankle']); v[1] = 0; const w = sub(ft.toe, ft.heel); w[1] = 0; extra[s ? 'стопа П' : 'стопа Л'].push(ang(v, w)); }
          if (fr.contact[s] && B[c + '_ankle']) feetY.push(B[c + '_ankle'][1]); });
        if (fr.headF) { const hd = d.rig.rows.find(r => r.at === 'neck').obj; const q = hd.getWorldQuaternion(new THREE.Quaternion()); const r0 = d.rig.restCache;
          const fw = d.rig.fwd0.clone().applyQuaternion(q.clone().multiply(d.rig.rows.find(r => r.at === 'neck').restWorld.clone().invert())); extra['лицо'].push(ang(fw.toArray(), fr.headF)); }
      }); }
    const st = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return { med: +s[s.length >> 1].toFixed(1), p90: +s[Math.floor(s.length * 0.9)].toFixed(1), max: +s[s.length - 1].toFixed(1) }; };
    const out = {}; for (const k in acc) out[k] = st(acc[k]); for (const k in extra) out[k] = st(extra[k]);
    feetY.sort((a, b) => a - b); out['щиколотка на опоре, y м'] = feetY.length ? { med: +feetY[feetY.length >> 1].toFixed(3), p10: +feetY[Math.floor(feetY.length * .1)].toFixed(3), p90: +feetY[Math.floor(feetY.length * .9)].toFixed(3) } : null;
    lastFrame = -1; return out;
  },
};

loop();
loadDance(S.dance).catch(fail);