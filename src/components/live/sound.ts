import { useEffect, useState } from "react";
import type { CueSound } from "../../data";

// Звуки экрана зала — синтез и записи через общую шину Web Audio.
// Звук играет только на экране зала, никогда на телефонах гостей (CLAUDE.md, раздел 7).

/** Набор звуков темы (`ThemeEffects.soundSet`): меняет тиканье, верный ответ и фанфары. */
export type SoundSetName = "classic" | "bells" | "jazz" | "disco" | "soft";
let soundSet: SoundSetName = "classic";

export function setSoundSet(name: SoundSetName): void {
  soundSet = name;
}

export type SoundName =
  | "tick"
  | "correct"
  | "fanfare"
  | "gong"
  | "drumroll"
  | "applause"
  | "wrong"
  | "whoosh"
  | "timeUp"
  | "roar"
  | "flame"
  | "dice"
  | "step"
  | "bonus"
  | "trap"
  | "sparkle"
  | "treasure"
  | "pop"
  | "ding"
  // «Бубликатор» (решение владельца 11 ноября 2026, звуки ТЗ): сирена предупреждения, бип приказа, удар просрочки, лязг
  // ремонта, свист метеоров, гул притяжения, тон огонька SOS (свой на цвет).
  | "siren"
  | "beep"
  | "thud"
  | "clank"
  | "whistle"
  | "hum"
  | "sos0"
  | "sos1"
  | "sos2"
  | "sos3"
  // Удар метеорита о щит или о корпус: тихий короткий «бум» с треском (повторный аудит 2c, №5).
  | "hit";

/** Раньше «без звука» запоминалось на устройстве — из-за этого экран молчал на следующих вечерах. */
const OLD_MUTE_KEY = "joyrest.soundOff";
const listeners = new Set<(muted: boolean) => void>();
/** «Выключить звук» на самом экране: только до перезагрузки страницы. */
let muted = false;
forgetOldMute();
let ctx: AudioContext | null = null;
/** Общий выход: «Включить звук / звук включён» на самом экране. */
let master: GainNode | null = null;
/** Эффекты (гонг, аплодисменты…): «Стоп» на пульте заменяет эту шину — всё, что звучит, глохнет. */
let effectsBus: GainNode | null = null;
/** Фоновая музыка: громкость с микшера пульта, приглушается под эффекты. */
let musicBus: GainNode | null = null;
let noise: AudioBuffer | null = null;
/** Микшер пульта (0–1) и «без звука». */
const mix = { music: 0.7, effects: 1, muted: false };
/** Приглушение музыки под эффект: 1 — как есть. */
let duck = 1;
let duckTimer = 0;

let duckUntil = 0;

function forgetOldMute(): void {
  try {
    localStorage.removeItem(OLD_MUTE_KEY);
  } catch {
    // Приватный режим — нечего чистить.
  }
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

/** Браузер разрешает звук только после касания: вызываем из обработчика нажатия. */
const readyListeners = new Set<(ready: boolean) => void>();

function notifyReady(): void {
  const ready = soundReady();
  readyListeners.forEach((l) => l(ready));
}

export function unlockSound(): void {
  try {
    // iPhone и iPad: без этого Web Audio молчит при включённом переключателе «Бесшумно».
    const nav = navigator as AudioSessionNavigator;
    if (nav.audioSession && nav.audioSession.type !== "playback") nav.audioSession.type = "playback";
  } catch {
    // Старый Safari — подсказка на экране просит выключить беззвучный режим.
  }
  try {
    if (!ctx) {
      ctx = new AudioContext();
      ctx.addEventListener("statechange", notifyReady);
    }
    // "interrupted" — iOS после блокировки экрана, звонка или Пункта управления.
    if (ctx.state !== "running") void ctx.resume().then(notifyReady, notifyReady);
    notifyReady();
  } catch {
    ctx = null;
  }
}

/**
 * Разрешение звука от любого касания, клика или клавиши — столько раз, сколько нужно: браузер
 * разрешает звук на отпускание пальца (не на нажатие), а iOS снова приостанавливает его после
 * блокировки экрана. Пока звук не идёт, слушаем; когда вкладка снова видна — пробуем продолжить.
 */
export function useSoundUnlock(): void {
  const ready = useSoundReady();
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && ctx && ctx.state !== "running") void ctx.resume().then(notifyReady, notifyReady);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  useEffect(() => {
    if (ready) return;
    const unlock = () => unlockSound();
    const events = ["pointerup", "touchend", "click", "keydown"] as const;
    events.forEach((e) => window.addEventListener(e, unlock, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, unlock));
  }, [ready]);
}

/** Включён ли звук браузером (было касание экрана). Пока нет — экран зала просит коснуться. */
export function useSoundReady(): boolean {
  const [ready, setReady] = useState(soundReady);
  useEffect(() => {
    readyListeners.add(setReady);
    setReady(soundReady());
    return () => {
      readyListeners.delete(setReady);
    };
  }, []);
  return ready;
}

export function soundReady(): boolean {
  return ctx !== null && ctx.state === "running";
}

export function setMuted(value: boolean): void {
  muted = value;
  if (ctx && master) master.gain.setTargetAtTime(value ? 0 : 0.9, ctx.currentTime, 0.05);
  if (!value) unlockSound();
  listeners.forEach((l) => l(value));
}

export function useMuted(): boolean {
  const [value, setValue] = useState(muted);
  useEffect(() => {
    listeners.add(setValue);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}

function masterNode(): GainNode | null {
  if (!ctx) return null;
  if (!master) {
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    master.connect(ctx.destination);
  }
  return master;
}

function effectsLevel(): number {
  return mix.muted ? 0 : mix.effects;
}

function musicLevel(): number {
  return mix.muted ? 0 : mix.music * duck;
}

/** Выход эффектов. */
function out(): AudioNode | null {
  const main = masterNode();
  if (!ctx || !main) return null;
  if (!effectsBus) {
    effectsBus = ctx.createGain();
    effectsBus.gain.value = effectsLevel();
    effectsBus.connect(main);
  }
  return effectsBus;
}

function musicOut(): GainNode | null {
  const main = masterNode();
  if (!ctx || !main) return null;
  if (!musicBus) {
    musicBus = ctx.createGain();
    musicBus.gain.value = musicLevel();
    musicBus.connect(main);
  }
  return musicBus;
}

/**
 * Свой синтез механики («Олимп»: лира, арфа, гром): общий контекст и шины платформы — поэтому
 * «Выключить звук» на экране, «Стоп» и микшер действуют и на него. null — звук ещё не разрешён.
 */
export function audioBuses(): { ctx: AudioContext; music: GainNode; effects: AudioNode } | null {
  const music = musicOut();
  const effects = out();
  if (!ctx || !music || !effects || ctx.state !== "running") return null;
  return { ctx, music, effects };
}

function applyLevels(): void {
  if (!ctx) return;
  effectsBus?.gain.setTargetAtTime(effectsLevel(), ctx.currentTime, 0.05);
  musicBus?.gain.setTargetAtTime(musicLevel(), ctx.currentTime, 0.25);
}

/** Микшер с пульта: громкость музыки и эффектов 0–100, «без звука». */
export function setMix(next: { music: number; effects: number; muted: boolean }): void {
  mix.music = Math.min(1, Math.max(0, next.music / 100));
  mix.effects = Math.min(1, Math.max(0, next.effects / 100));
  mix.muted = next.muted;
  applyLevels();
}

/** Музыка тише на время эффекта и потом плавно возвращается. */
function duckMusic(seconds: number): void {
  // Короткий эффект после длинного не возвращает музыку раньше конца длинного.
  const until = Math.max(duckUntil, Date.now() + seconds * 1000);
  duckUntil = until;
  duck = 0.3;
  applyLevels();
  window.clearTimeout(duckTimer);
  duckTimer = window.setTimeout(() => {
    duck = 1;
    duckUntil = 0;
    applyLevels();
  }, until - Date.now());
}

function tone(freq: number, start: number, duration: number, volume = 0.18, type: OscillatorType = "sine"): void {
  const dest = out();
  if (!ctx || !dest) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  const t = ctx.currentTime + start;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain).connect(dest);
  osc.start(t);
  osc.stop(t + duration + 0.05);
}

/** Белый шум (2 с), один на всё время работы экрана. */
function noiseBuffer(): AudioBuffer | null {
  if (!ctx) return null;
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noise;
}

/** Всплеск шума через фильтр: удар барабана, хлопок, шелест. */
function burst(
  start: number,
  duration: number,
  volume: number,
  filter: { type: BiquadFilterType; freq: number; q?: number; toFreq?: number },
  attack = 0.003,
): void {
  const dest = out();
  const buffer = noiseBuffer();
  if (!ctx || !dest || !buffer) return;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const f = ctx.createBiquadFilter();
  f.type = filter.type;
  const t = ctx.currentTime + start;
  f.frequency.setValueAtTime(filter.freq, t);
  if (filter.toFreq) f.frequency.exponentialRampToValueAtTime(filter.toFreq, t + duration);
  f.Q.value = filter.q ?? 1;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  src.connect(f).connect(gain).connect(dest);
  // Случайное место в шуме, чтобы удары не звучали одинаково; запись не должна кончиться раньше.
  src.start(t, Math.random() * Math.max(0, buffer.duration - duration - 0.1));
  src.stop(t + duration + 0.05);
}

/** Колокольчик: чистый тон и звонкий обертон с долгим хвостом. */
function bell(freq: number, start: number, volume = 0.12, duration = 1.6): void {
  tone(freq, start, duration, volume, "sine");
  tone(freq * 2.76, start, duration * 0.5, volume * 0.35, "sine");
  tone(freq * 5.4, start, duration * 0.25, volume * 0.15, "sine");
}

function tick(): void {
  if (soundSet === "bells") return bell(1760, 0, 0.06, 0.4);
  if (soundSet === "jazz") return burst(0, 0.05, 0.25, { type: "bandpass", freq: 2400, q: 6 });
  if (soundSet === "disco") return burst(0, 0.06, 0.18, { type: "highpass", freq: 7000 });
  if (soundSet === "soft") return tone(1046, 0, 0.18, 0.06, "sine");
  tone(880, 0, 0.12, 0.12, "triangle");
}

function correct(): void {
  if (soundSet === "bells") {
    bell(1318, 0);
    bell(1976, 0.14);
    return;
  }
  if (soundSet === "jazz") {
    // Мажорный септаккорд, мягко, как вибрафон.
    [523, 659, 784, 988].forEach((f) => tone(f, 0, 0.9, 0.06, "triangle"));
    return;
  }
  if (soundSet === "disco") {
    [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.06, 0.18, 0.09, "square"));
    return;
  }
  if (soundSet === "soft") {
    tone(784, 0, 0.6, 0.08);
    tone(1175, 0.16, 0.8, 0.07);
    return;
  }
  tone(660, 0, 0.25);
  tone(990, 0.14, 0.45);
}

function fanfare(): void {
  if (soundSet === "bells") {
    [1046, 1318, 1568, 2093].forEach((f, i) => bell(f, i * 0.18, 0.1));
    bell(2093, 0.8, 0.12, 2.4);
    return;
  }
  if (soundSet === "jazz") {
    [392, 494, 587, 740].forEach((f, i) => tone(f, i * 0.12, 0.5, 0.09, "triangle"));
    [523, 659, 784, 988].forEach((f) => tone(f, 0.6, 1.6, 0.07, "triangle"));
    return;
  }
  if (soundSet === "disco") {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.2, 0.09, "square"));
    [523, 659, 784].forEach((f) => tone(f, 0.75, 1, 0.07, "sawtooth"));
    burst(0.75, 1.2, 0.12, { type: "highpass", freq: 6000 });
    return;
  }
  if (soundSet === "soft") {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.22, 0.9, 0.07, "sine"));
    bell(1568, 0.9, 0.08, 2.2);
    return;
  }
  [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.16, 0.35, 0.16, "triangle"));
  tone(1047, 0.7, 1.1, 0.14, "triangle");
  tone(784, 0.7, 1.1, 0.1, "triangle");
}

function gong(): void {
  // Неровные обертоны и долгое затухание — как у настоящего гонга.
  [
    [98, 0.32, 5.5],
    [147, 0.18, 4.5],
    [196.5, 0.14, 4],
    [263, 0.09, 3],
    [339, 0.07, 2.4],
    [452, 0.05, 1.8],
  ].forEach(([f, v, d]) => tone(f as number, 0, d as number, v as number, "sine"));
  burst(0, 0.25, 0.25, { type: "lowpass", freq: 900 });
}

function drumroll(): void {
  // Дробь нарастает 2,4 с и заканчивается тарелкой.
  const length = 2.4;
  for (let t = 0; t < length; t += 0.045) {
    burst(t, 0.06, 0.05 + (t / length) * 0.22, { type: "bandpass", freq: 1800, q: 0.8 });
  }
  burst(length, 0.35, 0.4, { type: "lowpass", freq: 160 }, 0.002);
  burst(length, 1.8, 0.28, { type: "highpass", freq: 5000 }, 0.002);
}

function applause(): void {
  // Сотни коротких хлопков в случайные моменты, громкость растёт и спадает.
  const length = 3.2;
  for (let i = 0; i < 260; i++) {
    const t = Math.random() * length;
    const envelope = Math.sin((t / length) * Math.PI) ** 0.6;
    burst(t, 0.05, 0.06 * envelope, { type: "bandpass", freq: 900 + Math.random() * 1600, q: 1.2 });
  }
}

/**
 * Рык дракона: низкие «пилы» с хрипом (быстрая модуляция громкости), высота сначала растёт, потом падает,
 * сверху — шумное дыхание; всё через перегруз и низкочастотный фильтр, чтобы звучало утробно.
 */
function roar(): void {
  const dest = out();
  if (!ctx || !dest) return;
  const t = ctx.currentTime;
  const length = 1.6;
  const shaper = ctx.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 4);
  }
  shaper.curve = curve;
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.setValueAtTime(500, t);
  low.frequency.linearRampToValueAtTime(1400, t + 0.4);
  low.frequency.exponentialRampToValueAtTime(300, t + length);
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, t);
  master.gain.linearRampToValueAtTime(0.32, t + 0.12);
  master.gain.setValueAtTime(0.32, t + 0.7);
  master.gain.exponentialRampToValueAtTime(0.0001, t + length);
  // Хрип: громкость дрожит 28 раз в секунду.
  const growl = ctx.createGain();
  growl.gain.value = 0.6;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 28;
  const depth = ctx.createGain();
  depth.gain.value = 0.4;
  lfo.connect(depth).connect(growl.gain);
  growl.connect(shaper).connect(low).connect(master).connect(dest);
  for (const [base, detune] of [
    [62, 0],
    [93, 7],
    [124, -9],
  ] as const) {
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.detune.value = detune;
    osc.frequency.setValueAtTime(base * 0.8, t);
    osc.frequency.linearRampToValueAtTime(base * 1.25, t + 0.35);
    osc.frequency.exponentialRampToValueAtTime(base * 0.6, t + length);
    osc.connect(growl);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }
  lfo.start(t);
  lfo.stop(t + length + 0.05);
  burst(0, length, 0.18, { type: "bandpass", freq: 700, q: 0.8, toFreq: 250 }, 0.15);
}

/** Струя пламени: шумный «вжух» с гулом, от высокого к низкому. */
function flame(): void {
  burst(0, 1.3, 0.34, { type: "bandpass", freq: 2200, q: 0.7, toFreq: 380 }, 0.08);
  burst(0, 1.1, 0.3, { type: "lowpass", freq: 260 }, 0.05);
  tone(55, 0, 1, 0.12, "sawtooth");
}

/** Кубик: стук по столу — несколько ударов всё реже и тише. */
function dice(): void {
  const hits = [0, 0.09, 0.2, 0.33, 0.48, 0.62, 0.74];
  hits.forEach((t, i) => {
    const v = 0.32 * (1 - i / (hits.length + 1));
    burst(t, 0.05, v, { type: "bandpass", freq: 2600 + (i % 3) * 500, q: 3 });
    burst(t, 0.04, v * 0.6, { type: "lowpass", freq: 400 });
  });
}

/** Шаг фишки: деревянный «тук». */
function step(): void {
  tone(520, 0, 0.09, 0.1, "triangle");
  burst(0, 0.04, 0.12, { type: "bandpass", freq: 1500, q: 4 });
}

/** Бонус: взлёт и искры. */
function bonus(): void {
  [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.06, 0.35, 0.09, "triangle"));
  burst(0, 0.8, 0.15, { type: "bandpass", freq: 500, q: 1.5, toFreq: 6000 }, 0.1);
}

/** Ловушка: падение вниз. */
function trap(): void {
  const dest = out();
  if (!ctx || !dest) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sawtooth";
  const t = ctx.currentTime;
  osc.frequency.setValueAtTime(600, t);
  osc.frequency.exponentialRampToValueAtTime(70, t + 0.8);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.12, t + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = 1800;
  osc.connect(f).connect(gain).connect(dest);
  osc.start(t);
  osc.stop(t + 0.95);
  burst(0.75, 0.3, 0.3, { type: "lowpass", freq: 180 });
}

/** Сокровище (заставка суперигры): короткая дробь, удар и звенящий аккорд с блёстками. */
function treasure(): void {
  for (let t = 0; t < 1.1; t += 0.05) burst(t, 0.06, 0.04 + (t / 1.1) * 0.16, { type: "bandpass", freq: 1600, q: 0.8 });
  burst(1.1, 0.4, 0.35, { type: "lowpass", freq: 150 }, 0.002);
  [523, 659, 784, 1047].forEach((f) => tone(f, 1.1, 1.6, 0.07, "triangle"));
  [1568, 2093, 2637, 3136, 2637, 3520].forEach((f, i) => tone(f, 1.25 + i * 0.09, 0.4, 0.04, "sine"));
}

/** Искры: короткие звонкие блёстки. */
function sparkle(): void {
  [1568, 2093, 2637, 3136].forEach((f, i) => tone(f, i * 0.05 + Math.random() * 0.03, 0.25, 0.05, "sine"));
}

/** Крышка бочонка: короткий хлопок с призвуком. */
function pop(): void {
  burst(0, 0.08, 0.4, { type: "bandpass", freq: 900, q: 1.2 }, 0.002);
  tone(880, 0, 0.12, 0.08, "triangle");
  tone(1320, 0.02, 0.18, 0.05, "sine");
}

/** Номер бочонка: звон колокольчика и искры. */
function ding(): void {
  [1047, 1319, 1568].forEach((f, i) => tone(f, i * 0.03, 1.4, 0.07, "sine"));
  [2093, 2637, 3136].forEach((f, i) => tone(f, 0.15 + i * 0.07, 0.4, 0.035, "sine"));
}

/**
 * Барабан лото (решение владельца 27 октября 2026): бочонки стучат друг о друга и о прутья — щелчки, которые
 * учащаются при разгоне и редеют при остановке. `profile(t)` — скорость барабана 0…1 в секунду `t`.
 */
export function drumRattle(seconds: number, profile: (t: number) => number): void {
  if (muted || !soundReady()) return;
  duckMusic(seconds);
  let t = 0;
  let i = 0;
  while (t < seconds) {
    const speed = Math.max(0.05, Math.min(1, profile(t)));
    const v = 0.05 + speed * 0.16;
    burst(t, 0.035, v, { type: "bandpass", freq: 1700 + ((i * 7919) % 1400), q: 3.5 });
    if (i % 3 === 0) burst(t + 0.01, 0.05, v * 0.5, { type: "lowpass", freq: 420 });
    // Быстрый барабан — щелчок каждые ~35 мс, медленный — раз в ~300 мс.
    t += 0.035 + (1 - speed) * 0.27 + ((i * 31) % 7) * 0.006;
    i += 1;
  }
}

/** Тон, скользящий по высоте: сирена, свист. */
function glide(from: number, to: number, start: number, duration: number, volume: number, type: OscillatorType = "sine"): void {
  const dest = out();
  if (!ctx || !dest) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  const t = ctx.currentTime + start;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + duration);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.05);
  gain.gain.setValueAtTime(volume, t + duration * 0.8);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain).connect(dest);
  osc.start(t);
  osc.stop(t + duration + 0.05);
}

/** Сирена предупреждения: два «ву-у» вверх и вниз. */
function siren(): void {
  glide(520, 880, 0, 0.55, 0.05, "sawtooth");
  glide(880, 520, 0.55, 0.55, 0.05, "sawtooth");
  glide(520, 880, 1.1, 0.55, 0.05, "sawtooth");
  glide(880, 520, 1.65, 0.55, 0.05, "sawtooth");
}

/** Бип нового приказа: короткий и тихий (экран склеивает частые). */
function beep(): void {
  tone(1320, 0, 0.08, 0.045, "square");
}

/** Удар просрочки: глухой низкий удар. */
function thud(): void {
  burst(0, 0.22, 0.35, { type: "lowpass", freq: 220 }, 0.004);
  tone(72, 0, 0.3, 0.16, "sine");
}

/** Удар метеорита о щит: тихий короткий «бум» и треск, чуть разная высота, чтобы частые удары не сливались. */
function hit(): void {
  const k = 0.85 + Math.random() * 0.3;
  burst(0, 0.12, 0.12, { type: "lowpass", freq: 900 * k, toFreq: 300 }, 0.002);
  tone(96 * k, 0, 0.18, 0.07, "sine");
  burst(0.01, 0.08, 0.04, { type: "highpass", freq: 3200 }, 0.002);
}

/** Лязг ремонта: металлические удары ключом. */
function clank(): void {
  [0, 0.18, 0.36].forEach((t, i) => {
    burst(t, 0.12, 0.22, { type: "bandpass", freq: 2600 + i * 300, q: 9 }, 0.002);
    tone(523 + i * 40, t, 0.25, 0.05, "triangle");
    tone(1390 + i * 60, t, 0.18, 0.03, "sine");
  });
}

/** Свист метеоров: падающий тон и шелест. */
function whistle(): void {
  glide(2600, 520, 0, 1.1, 0.05, "sine");
  glide(2100, 380, 0.35, 1.0, 0.035, "sine");
  burst(0.1, 1.2, 0.08, { type: "highpass", freq: 3000, toFreq: 900 }, 0.3);
}

/** Гул притяжения: низкий дрожащий гул. */
function hum(): void {
  tone(55, 0, 2.6, 0.12, "sawtooth");
  tone(58, 0, 2.6, 0.1, "sawtooth");
  burst(0, 2.4, 0.08, { type: "lowpass", freq: 160 }, 0.4);
}

/** Тон огонька SOS: у каждого цвета своя нота (красный — до, жёлтый — ми, зелёный — соль, синий — до октавой выше). */
export const SOS_TONES = [523, 659, 784, 1047] as const;

function sosTone(color: number): void {
  const f = SOS_TONES[color] ?? 523;
  tone(f, 0, 0.5, 0.08, "triangle");
  tone(f * 2, 0, 0.25, 0.025, "sine");
}

const DUCK_SECONDS: Partial<Record<SoundName, number>> = { siren: 2.3, whistle: 1.3, hum: 2.6, clank: 0.7, treasure: 3, dice: 0.9, bonus: 1, trap: 1.1, roar: 1.8, flame: 1.4, gong: 3, drumroll: 3.5, applause: 3.5, fanfare: 2.5, wrong: 1.2, whoosh: 1 };

export function playSound(name: SoundName): void {
  if (muted || !soundReady()) return;
  const duckFor = DUCK_SECONDS[name];
  if (duckFor) duckMusic(duckFor);
  if (name === "tick") tick();
  if (name === "correct") correct();
  if (name === "fanfare") fanfare();
  if (name === "gong") gong();
  if (name === "drumroll") drumroll();
  // Аплодисменты — запись (Pixabay), пока она не скачалась — синтезированные.
  if (name === "applause") {
    if (SAMPLES.applause) playSampleOr("applause", applause);
    else applause();
  }
  if (name === "wrong") {
    tone(110, 0, 0.7, 0.14, "sawtooth");
    tone(116, 0, 0.7, 0.14, "sawtooth");
  }
  if (name === "dice") dice();
  if (name === "step") step();
  if (name === "bonus") bonus();
  if (name === "trap") trap();
  if (name === "sparkle") sparkle();
  if (name === "treasure") treasure();
  if (name === "pop") pop();
  if (name === "ding") ding();
  if (name === "roar") roar();
  if (name === "flame") flame();
  if (name === "whoosh") burst(0, 0.7, 0.3, { type: "bandpass", freq: 300, q: 2, toFreq: 4000 }, 0.25);
  if (name === "siren") siren();
  if (name === "beep") beep();
  if (name === "thud") thud();
  if (name === "hit") hit();
  if (name === "clank") clank();
  if (name === "whistle") whistle();
  if (name === "hum") hum();
  if (name === "sos0" || name === "sos1" || name === "sos2" || name === "sos3") sosTone(Number(name.slice(3)));
  if (name === "timeUp") {
    tone(784, 0, 0.3, 0.16, "triangle");
    tone(523, 0.25, 0.6, 0.16, "triangle");
  }
}

// ---------- Звуки-файлы (public/sounds, в имени — версия: кэш на год) ----------

/**
 * Встроенные звуки и музыка-файлы платформы. Только с чистыми правами (свои, купленные, Pixabay
 * Content License); источник каждого файла — public/sounds/SOURCES.md. Нет файла — играет
 * синтезированный звук (`fallback`). Новая версия файла — новое имя (кэш на год).
 */
export type SampleName = "dragonAttack" | "dragonHurt" | "millionaireLobby" | "superChest" | "breakA" | "breakB" | "teamsIntro" | "applause" | "lobby" | "questionIntro" | "superPick" | "mafiaNight" | "durakTable" | "thinkLow" | "thinkHigh" | "milQuestion" | "milLock" | "milRight" | "milWrong" | "milLifeline" | "dragonBattle" | "milStart" | "milBed" | "milVote" | "lottoIntro" | "lobbyTokyo" | "lobbyFocus" | "lobbyLofi" | "treeChristmas" | "treeLullaby" | "treeFireplace";

export const SAMPLES: Partial<Record<SampleName, string>> = {
  dragonAttack: "/sounds/dragon-attack-2.mp3",
  /** Автоматические аплодисменты в играх, на пьедестале и слайде «Спасибо». */
  applause: "/sounds/applause-1.mp3",
  /** Перерыв: два трека по кругу с наплывом. */
  breakA: "/sounds/break-golden-hour-1.mp3",
  breakB: "/sounds/break-event-1.mp3",
  /** Заставка «Вопрос 2 из 8» (до показа вопроса). */
  questionIntro: "/sounds/question-intro-1.mp3",
  /** Суперигра: пока капитаны выбирают уровень и отвечают. */
  superPick: "/sounds/super-pick-1.mp3",
  /** «Мафия»: ночь (раздача ролей и ночные ходы) — своя музыка, создана кодом (`scripts/sounds/mafia-night.py`). */
  mafiaNight: "/sounds/mafia-night-2.mp3",
  /** Лобби: на экране QR, ждём гостей. */
  lobby: "/sounds/lobby-1.mp3",
  lobbyTokyo: "/sounds/lobby-tokyo-1.mp3",
  lobbyFocus: "/sounds/lobby-focus-1.mp3",
  lobbyLofi: "/sounds/lobby-lofi-1.mp3",
  treeChristmas: "/sounds/tree-christmas-1.mp3",
  treeLullaby: "/sounds/tree-lullaby-1.mp3",
  treeFireplace: "/sounds/tree-fireplace-1.mp3",
  /** «Дурак»: тихий фон за столом всю партию. */
  durakTable: "/sounds/durak-table-1.mp3",
  /** «Бой с драконом»: громко в лобби (QR, ждём гостей), тихо фоном во время боя. */
  dragonBattle: "/sounds/dragon-battle-1.mp3",
  /** «Представить команды». */
  teamsIntro: "/sounds/teams-intro-1.mp3",
  /** Напряжение, пока открыт вопрос («Миллион на кону», «Ставка на знания»): своя музыка, создана кодом (`scripts/sounds/millionaire.py`). */
  thinkLow: "/sounds/millionaire-think-low-1.mp3",
  /** То же на старших ступенях «Миллиона на кону» — быстрее и плотнее. */
  thinkHigh: "/sounds/millionaire-think-high-1.mp3",
  /** «Миллион на кону»: вопрос на экране, «окончательный ответ», верно, неверно, подсказка. */
  milQuestion: "/sounds/millionaire-question-1.mp3",
  milLock: "/sounds/millionaire-lock-1.mp3",
  milRight: "/sounds/millionaire-right-1.mp3",
  milWrong: "/sounds/millionaire-wrong-1.mp3",
  milLifeline: "/sounds/millionaire-lifeline-1.mp3",
  /** «Миллион на кону»: гости входят и появляются поля (до первого вопроса); фон вопроса — от показа до последних 10 секунд.
   * Файлы прислал владелец и попросил встроить (решение 14 октября 2026, `public/sounds/SOURCES.md`). */
  milStart: "/sounds/millionaire-start-1.mp3",
  milBed: "/sounds/millionaire-bed-1.mp3",
  /** «Миллион на кону»: помощь зала — пока зал голосует (прислал владелец, 14 октября 2026). */
  milVote: "/sounds/millionaire-vote-1.mp3",
  /** Музыкальное лото: заставка «Откройте карточки» — лёгкий фон, своя мелодия (`scripts/sounds/lotto-intro.py`). */
  lottoIntro: "/sounds/lotto-intro-1.mp3",
};

/** Встроенная музыка момента: перерыв, представление команд. */
export const BUILTIN_MUSIC = {
  break: [SAMPLES.breakA, SAMPLES.breakB].filter((u): u is string => Boolean(u)),
  teams: [SAMPLES.teamsIntro].filter((u): u is string => Boolean(u)),
  // Лобби игр без своей музыки: четыре спокойных трека (лоу-фай) по очереди (решение владельца 18 октября 2026).
  lobby: [SAMPLES.lobby, SAMPLES.lobbyTokyo, SAMPLES.lobbyFocus, SAMPLES.lobbyLofi].filter((u): u is string => Boolean(u)),
  questionIntro: [SAMPLES.questionIntro].filter((u): u is string => Boolean(u)),
  superPick: [SAMPLES.superPick].filter((u): u is string => Boolean(u)),
  // Один трек дважды: следующий круг вступает наплывом, стык mp3 не слышен.
  mafiaNight: [SAMPLES.mafiaNight, SAMPLES.mafiaNight].filter((u): u is string => Boolean(u)),
  durakTable: [SAMPLES.durakTable, SAMPLES.durakTable].filter((u): u is string => Boolean(u)),
  thinkLow: [SAMPLES.thinkLow, SAMPLES.thinkLow].filter((u): u is string => Boolean(u)),
  thinkHigh: [SAMPLES.thinkHigh, SAMPLES.thinkHigh].filter((u): u is string => Boolean(u)),
  dragonLobby: [SAMPLES.dragonBattle, SAMPLES.dragonBattle].filter((u): u is string => Boolean(u)),
  dragonBattle: [SAMPLES.dragonBattle, SAMPLES.dragonBattle].filter((u): u is string => Boolean(u)),
  milStart: [SAMPLES.milStart, SAMPLES.milStart].filter((u): u is string => Boolean(u)),
  milBed: [SAMPLES.milBed, SAMPLES.milBed].filter((u): u is string => Boolean(u)),
  milVote: [SAMPLES.milVote, SAMPLES.milVote].filter((u): u is string => Boolean(u)),
  lottoIntro: [SAMPLES.lottoIntro, SAMPLES.lottoIntro].filter((u): u is string => Boolean(u)),
  // «Аквариум и Ёлка» (решение владельца 18 октября 2026): у рыбок — три лоу-фай трека, у ёлки — три новогодних, по очереди.
  aquaMusic: [SAMPLES.lobbyTokyo, SAMPLES.lobbyFocus, SAMPLES.lobbyLofi].filter((u): u is string => Boolean(u)),
  treeMusic: [SAMPLES.treeChristmas, SAMPLES.treeLullaby, SAMPLES.treeFireplace].filter((u): u is string => Boolean(u)),
  // «Ставка на знания»: тихий фон, пока на экране поле (решение владельца 22 октября 2026, ~20%).
  boardBed: [SAMPLES.lobbyLofi, SAMPLES.lobbyFocus, SAMPLES.lobbyTokyo].filter((u): u is string => Boolean(u)),
} as const;

/** Громкость встроенной музыки момента (1 — как обычно); фон за столом и фон боя — тихо. */
export const BUILTIN_VOLUME: Partial<Record<keyof typeof BUILTIN_MUSIC, number>> = { durakTable: 0.35, thinkLow: 0.55, thinkHigh: 0.6, dragonBattle: 0.75, milBed: 0.7, lottoIntro: 0.6, boardBed: 0.2 };


const sampleBuffers = new Map<string, Promise<AudioBuffer | null>>();

function loadSample(name: SampleName): Promise<AudioBuffer | null> {
  const url = SAMPLES[name];
  return url ? loadSampleFile(url) : Promise.resolve(null);
}

function loadSampleFile(url: string): Promise<AudioBuffer | null> {
  const cached = sampleBuffers.get(url);
  if (cached) return cached;
  const audio = ctx;
  if (!audio) return Promise.resolve(null);
  const job = fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((data) => audio.decodeAudioData(data))
    .catch(() => {
      // Не скачался — в следующий раз попробуем снова.
      sampleBuffers.delete(url);
      return null;
    });
  sampleBuffers.set(url, job);
  return job;
}

/** Скачать звуки заранее (экран зала при открытии игры), чтобы удар звучал сразу. */
export function preloadSamples(names: SampleName[]): void {
  if (!ctx) return;
  names.forEach((n) => void loadSample(n));
}

/**
 * Сыграть звук-файл через шину эффектов (громкость микшера, «Стоп», приглушение музыки).
 * Файла ещё нет (или не скачался) — играет `fallback` (синтезированный), чтобы удар не был беззвучным.
 */
export function playSample(name: SampleName, fallback?: SoundName, volume = 1): void {
  if (muted || !soundReady()) return;
  const dest = out();
  if (!ctx || !dest) return;
  const audio = ctx;
  void loadSample(name).then((buffer) => {
    if (!buffer) {
      if (fallback) playSound(fallback);
      return;
    }
    const target = out();
    if (!target) return;
    duckMusic(buffer.duration + 0.3);
    const src = audio.createBufferSource();
    src.buffer = buffer;
    const gain = audio.createGain();
    gain.gain.value = volume;
    src.connect(gain).connect(target);
    src.start();
  });
}

/** Звук-файл без шума: нет файла — синтезированная замена (без повторного приглушения музыки). */
function playSampleOr(name: SampleName, fallback: () => void): void {
  const dest = out();
  if (!ctx || !dest) return;
  const audio = ctx;
  void loadSample(name).then((buffer) => {
    if (!buffer) {
      fallback();
      return;
    }
    const target = out();
    if (!target) return;
    duckMusic(buffer.duration + 0.3);
    const src = audio.createBufferSource();
    src.buffer = buffer;
    src.connect(target);
    src.start();
  });
}

type CueEffect = Exclude<CueSound, "stop">;

/** Секунды начала и конца выбраны по записям, чтобы пропустить тишину и сохранить затухание. */
const CUE_RECORDINGS: Record<CueEffect, { url: string; start: number; end: number; volume: number }> = {
  gong: { url: "/sounds/gong-1.mp3", start: 0, end: 6.85, volume: 0.9 },
  drumroll: { url: "/sounds/drumroll-1.mp3", start: 0.34, end: 5.25, volume: 1 },
  fanfare: { url: "/sounds/fanfare-1.mp3", start: 0, end: 6.35, volume: 0.9 },
  applause: { url: "/sounds/applause-2.mp3", start: 1.1, end: 7.35, volume: 1 },
  wrong: { url: "/sounds/error-1.mp3", start: 0.62, end: 1.78, volume: 0.44 },
};

/** Для каждой кнопки — один запуск, включая ожидание mp3. Повтор начинает этот эффект сначала. */
const cuePlays = new Map<CueEffect, { source?: AudioBufferSourceNode }>();

export function preloadCueSounds(): void {
  for (const recording of Object.values(CUE_RECORDINGS)) void loadSampleFile(recording.url);
}

export function playCueSound(sound: CueSound): void {
  if (sound === "stop") {
    stopAllSounds();
    return;
  }
  const audio = ctx;
  if (!audio || !soundReady() || muted || mix.muted) return;
  cuePlays.get(sound)?.source?.stop();
  const play: { source?: AudioBufferSourceNode } = {};
  cuePlays.set(sound, play);
  const recording = CUE_RECORDINGS[sound];

  void loadSampleFile(recording.url).then((buffer) => {
    if (cuePlays.get(sound) !== play) return;
    const duration = buffer ? Math.min(buffer.duration, recording.end) - recording.start : 0;
    if (!buffer || duration <= 0 || !soundReady() || muted || mix.muted) {
      cuePlays.delete(sound);
      return;
    }
    const target = out();
    if (!target) {
      cuePlays.delete(sound);
      return;
    }
    const source = audio.createBufferSource();
    const gain = audio.createGain();
    source.buffer = buffer;
    gain.gain.value = recording.volume;
    source.connect(gain).connect(target);
    play.source = source;
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (cuePlays.get(sound) === play) cuePlays.delete(sound);
    };
    duckMusic(duration + 0.3);
    source.start(0, recording.start, duration);
  });
}

/** «Стоп»: заглушить все эффекты и отменить ожидающие записи. Фоновая музыка продолжает играть. */
export function stopAllSounds(): void {
  for (const { source } of cuePlays.values()) source?.stop();
  cuePlays.clear();
  stopFragment();
  if (!ctx || !effectsBus) return;
  const old = effectsBus;
  effectsBus = null;
  old.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  window.setTimeout(() => old.disconnect(), 400);
  window.clearTimeout(duckTimer);
  duck = 1;
  duckUntil = 0;
  applyLevels();
}

// ---------- Фоновая музыка (файлы ведущих, CLAUDE.md, раздел 7, «Музыка») ----------

let player: HTMLAudioElement | null = null;
let playerSource: MediaElementAudioSourceNode | null = null;
/** Громкость и затухания отрезка трека ведущего (поверх микшера). */
let playerGain: GainNode | null = null;
let clipTimer = 0;
let playerClip: { start: number; end: number | null; fadeIn: number; fadeOut: number; volume: number } | null = null;

function musicElement(): HTMLAudioElement | null {
  if (!ctx) return null;
  if (!player) {
    player = new Audio();
    player.loop = true;
    player.preload = "auto";
    const bus = musicOut();
    if (!bus) return null;
    // Через Web Audio — чтобы работали микшер и приглушение (у iPhone громкость <audio> не меняется).
    playerSource = ctx.createMediaElementSource(player);
    playerGain = ctx.createGain();
    playerSource.connect(playerGain).connect(bus);
  }
  return player;
}

function rampPlayer(to: number, seconds: number): void {
  if (!ctx || !playerGain) return;
  const t = ctx.currentTime;
  playerGain.gain.cancelScheduledValues(t);
  playerGain.gain.setValueAtTime(playerGain.gain.value, t);
  playerGain.gain.linearRampToValueAtTime(to, t + Math.max(0.03, seconds));
}

/**
 * Отрезок трека по кругу: с `start`, плавное начало, у `end` (или конца файла) — затухание и снова с начала
 * отрезка. Следит раз в 0,2 с (по `currentTime`, точнее не нужно).
 */
function watchClip(): void {
  window.clearInterval(clipTimer);
  const el = player;
  const clip = playerClip;
  if (!el || !clip) return;
  let fading = false;
  clipTimer = window.setInterval(() => {
    if (el.paused) return;
    const end = clip.end ?? (Number.isFinite(el.duration) ? el.duration : null);
    if (end === null) return;
    if (!fading && clip.fadeOut > 0 && el.currentTime >= end - clip.fadeOut) {
      fading = true;
      rampPlayer(0, clip.fadeOut);
    }
    if (el.currentTime >= end - 0.15 || (el.ended && clip.end === null)) {
      fading = false;
      el.currentTime = clip.start;
      if (playerGain) playerGain.gain.value = clip.fadeIn > 0 ? 0 : clip.volume / 100;
      rampPlayer(clip.volume / 100, clip.fadeIn);
      if (el.paused) void el.play().catch(() => undefined);
    }
  }, 200);
}

/** Включить трек: с начала (новый запуск) или продолжить. false — браузер не дал (нет касания экрана). */
export async function playMusic(url: string, fromStart: boolean, clip?: { start: number; end: number | null; fadeIn: number; fadeOut: number; volume: number }): Promise<boolean> {
  // Достаточно, чтобы звук был создан: в момент касания он ещё «просыпается» (resume), а запуск плеера
  // должен случиться прямо в касании — иначе Safari и телевизоры его не пропустят. Пока звук спит,
  // экран и так просит коснуться (useSoundReady).
  if (!ctx) return false;
  const el = musicElement();
  if (!el) return false;
  // Ведущий включил музыку — фрагмент «Узнай по нотам» замолкает, музыка уже не «ждёт» его.
  silenceFragment();
  // Музыка ведущего главнее встроенной (перерыв, представление команд).
  if (builtinKey) stopBuiltinMusic(1.5);
  if (el.src !== url) el.src = url;
  playerClip = clip ?? null;
  // Отрезок с концом — круг ведёт таймер (конец отрезка не конец файла).
  el.loop = !clip || (clip.end === null && clip.fadeOut === 0);
  const volume = (clip?.volume ?? 100) / 100;
  if (fromStart) {
    el.currentTime = clip?.start ?? 0;
    if (playerGain) playerGain.gain.value = clip && clip.fadeIn > 0 ? 0 : volume;
  }
  try {
    await el.play();
    if (fromStart && clip && clip.fadeIn > 0) rampPlayer(volume, clip.fadeIn);
    else rampPlayer(volume, 0.2);
    watchClip();
    return true;
  } catch {
    return false;
  }
}

export function pauseMusic(): void {
  // Ведущий поставил музыку на паузу во время фрагмента — после фрагмента она не включится сама.
  resumeAfterFragment = false;
  player?.pause();
}

export function stopMusic(): void {
  resumeAfterFragment = false;
  if (!player) return;
  player.pause();
  player.currentTime = 0;
}

// ---------- Встроенная музыка платформы (перерыв, представление команд) ----------
// Треки с чистыми правами из public/sounds (SAMPLES). Два плеера по очереди: плавное начало,
// следующий трек вступает за несколько секунд до конца прежнего (наплыв), по кругу. Музыка
// ведущего главнее: пока она играет, встроенная молчит.

interface Deck {
  el: HTMLAudioElement;
  gain: GainNode;
}

const decks: Deck[] = [];
let builtinKey: string | null = null;
let builtinList: string[] = [];
let builtinIndex = 0;
let builtinDeck = 0;
let builtinTimer = 0;
/** Громкость текущей встроенной музыки (0–1). */
let builtinVolume = 1;
/** Секунды наплыва между треками и плавного начала и конца. */
const CROSSFADE = 4;
const FADE_IN = 2.5;
const FADE_OUT = 1.5;

// ---------- Громкость фоновой музыки на этом экране ----------
// Решение владельца 22 октября 2026: музыка лобби «орёт», а «Выключить звук» глушит всё. Отдельный ползунок
// на экране зала — только встроенная фоновая музыка платформы (лобби, перерыв, музыка момента игры); музыка
// ведущего, микшер пульта и звуки эффектов от него не зависят. Запоминается на этом устройстве.
const BED_KEY = "joyrest.hall.bed";
function readBed(): number {
  try {
    const raw = window.localStorage.getItem(BED_KEY);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 100;
  } catch {
    return 100;
  }
}
let bedPercent = typeof window === "undefined" ? 100 : readBed();
let bedBus: GainNode | null = null;
const bedListeners = new Set<(v: number) => void>();

function bedOut(): GainNode | null {
  const bus = musicOut();
  if (!ctx || !bus) return null;
  if (!bedBus) {
    bedBus = ctx.createGain();
    bedBus.gain.value = bedPercent / 100;
    bedBus.connect(bus);
  }
  return bedBus;
}

/**
 * Шина фоновой музыки экрана (под ползунком «🎵 Фон»): для своей музыки механики («Бубликатор» — музыка полёта, `loopMusic.ts`).
 * null — звук ещё не разрешён.
 */
export function bedBuses(): { ctx: AudioContext; bed: GainNode } | null {
  const bed = bedOut();
  if (!ctx || !bed) return null;
  return { ctx, bed };
}

/** Громкость фоновой музыки на этом экране, 0–100. */
export function bedVolume(): number {
  return bedPercent;
}

export function setBedVolume(value: number): void {
  bedPercent = Math.min(100, Math.max(0, Math.round(value)));
  try {
    window.localStorage.setItem(BED_KEY, String(bedPercent));
  } catch {
    // Нет хранилища (приватный режим, телевизор) — громкость живёт до перезагрузки.
  }
  if (ctx && bedBus) bedBus.gain.setTargetAtTime(bedPercent / 100, ctx.currentTime, 0.1);
  for (const l of bedListeners) l(bedPercent);
}

export function useBedVolume(): number {
  const [value, setValue] = useState(bedPercent);
  useEffect(() => {
    bedListeners.add(setValue);
    setValue(bedPercent);
    return () => {
      bedListeners.delete(setValue);
    };
  }, []);
  return value;
}

function deck(i: number): Deck | null {
  if (!ctx) return null;
  const have = decks[i];
  if (have) return have;
  const bus = bedOut();
  if (!bus) return null;
  const el = new Audio();
  el.preload = "auto";
  const gain = ctx.createGain();
  gain.gain.value = 0;
  ctx.createMediaElementSource(el).connect(gain).connect(bus);
  const made = { el, gain };
  decks[i] = made;
  return made;
}

function rampDeck(d: Deck, to: number, seconds: number): void {
  if (!ctx) return;
  const t = ctx.currentTime;
  d.gain.gain.cancelScheduledValues(t);
  d.gain.gain.setValueAtTime(d.gain.gain.value, t);
  d.gain.gain.linearRampToValueAtTime(to, t + Math.max(0.05, seconds));
}

/** Запустить трек списка на свободном плеере и запланировать наплыв следующего. */
async function startBuiltinTrack(fade: number): Promise<boolean> {
  const url = builtinList[builtinIndex % builtinList.length];
  const d = deck(builtinDeck);
  if (!url || !d) return false;
  d.el.src = url;
  d.el.currentTime = 0;
  d.el.loop = builtinList.length === 1;
  try {
    await d.el.play();
  } catch {
    return false;
  }
  rampDeck(d, builtinVolume, fade);
  window.clearTimeout(builtinTimer);
  if (builtinList.length > 1) {
    const key = builtinKey;
    const plan = () => {
      const left = (d.el.duration || 0) - d.el.currentTime;
      if (builtinKey !== key) return;
      if (Number.isFinite(left) && left > 0 && left <= CROSSFADE + 0.3) {
        // Наплыв: этот трек затихает, следующий на другом плеере вступает.
        rampDeck(d, 0, CROSSFADE);
        const old = d.el;
        window.setTimeout(() => old.pause(), CROSSFADE * 1000 + 300);
        builtinIndex = (builtinIndex + 1) % builtinList.length;
        builtinDeck = 1 - builtinDeck;
        void startBuiltinTrack(CROSSFADE);
        return;
      }
      builtinTimer = window.setTimeout(plan, 500);
    };
    builtinTimer = window.setTimeout(plan, 500);
  }
  return true;
}

/**
 * Включить встроенную музыку (список адресов, по кругу с наплывом). Тот же `key` — уже играет, ничего
 * не делаем. false — браузер не дал звук (нужно касание экрана).
 */
export async function playBuiltinMusic(key: string, urls: string[], volume = 1): Promise<boolean> {
  // Как у playMusic: звук создан — пробуем; в касании плеер запускается сразу.
  if (!ctx || urls.length === 0) return false;
  const level = Math.max(0, Math.min(1, volume));
  if (builtinKey === key && decks.some((d) => !d.el.paused)) {
    if (level !== builtinVolume) {
      builtinVolume = level;
      const cur = decks[builtinDeck];
      if (cur && !cur.el.paused) rampDeck(cur, level, FADE_OUT);
    }
    return true;
  }
  // Тот же трек, другой момент (лобби → бой): музыка не обрывается, меняется только громкость.
  const same = builtinKey !== null && urls.length === builtinList.length && urls.every((u, i) => u === builtinList[i]);
  if (same && decks.some((d) => !d.el.paused)) {
    builtinKey = key;
    builtinVolume = level;
    // Меняем громкость только у звучащего сейчас плеера (второй может затихать в наплыве).
    const cur = decks[builtinDeck];
    if (cur && !cur.el.paused) rampDeck(cur, level, FADE_IN);
    return true;
  }
  stopBuiltinMusic(1);
  // Музыка ведущего на паузе, пока звучит встроенная.
  player?.pause();
  builtinKey = key;
  builtinList = urls;
  builtinVolume = level;
  builtinIndex = 0;
  const free = decks.findIndex((d) => d.el.paused);
  builtinDeck = free >= 0 ? free : decks.length < 2 ? decks.length : 0;
  const ok = await startBuiltinTrack(FADE_IN);
  if (!ok) builtinKey = null;
  return ok;
}

/** Плавно выключить встроенную музыку. */
export function stopBuiltinMusic(fade = FADE_OUT): void {
  builtinKey = null;
  window.clearTimeout(builtinTimer);
  for (const d of decks) {
    if (d.el.paused) continue;
    rampDeck(d, 0, fade);
    const el = d.el;
    window.setTimeout(() => {
      if (builtinKey === null || d.gain.gain.value < 0.01) el.pause();
    }, fade * 1000 + 200);
  }
}

// ---------- Фрагмент трека («Узнай по нотам», музыкальное лото, гонка, «Ставка на знания») ----------

let fragmentEl: HTMLAudioElement | null = null;
let fragmentGain: GainNode | null = null;
let fragmentTimer = 0;
/** Фоновая музыка играла до фрагмента — после него продолжится. */
let resumeAfterFragment = false;
/** Сколько осталось звучать фрагменту (для паузы, пока отвечают): мс; конец — с затуханием. */
let fragmentLeft = 0;
let fragmentFadeOut = 0;
let fragmentStartedAt = 0;
let fragmentPaused = false;

export interface FragmentOptions {
  /** Плавное начало, секунд (0 — сразу громко). */
  fadeIn?: number;
  /** Затухание в конце, секунд (0 — обрыв). */
  fadeOut?: number;
}

function fragmentElement(): HTMLAudioElement | null {
  if (!ctx) return null;
  if (!fragmentEl) {
    const bus = musicOut();
    if (!bus) return null;
    fragmentEl = new Audio();
    fragmentEl.preload = "auto";
    fragmentGain = ctx.createGain();
    fragmentGain.connect(bus);
    ctx.createMediaElementSource(fragmentEl).connect(fragmentGain);
  }
  return fragmentEl;
}

function rampFragment(to: number, seconds: number): void {
  if (!ctx || !fragmentGain) return;
  const g = fragmentGain.gain;
  g.cancelScheduledValues(ctx.currentTime);
  g.setValueAtTime(g.value, ctx.currentTime);
  if (seconds <= 0) g.setValueAtTime(to, ctx.currentTime);
  else g.linearRampToValueAtTime(to, ctx.currentTime + seconds);
}

function scheduleEnd(ms: number, fadeOut: number): void {
  window.clearTimeout(fragmentTimer);
  fragmentLeft = ms;
  fragmentFadeOut = fadeOut;
  fragmentStartedAt = performance.now();
  if (ms <= 0) return;
  const fadeMs = Math.min(ms, fadeOut * 1000);
  fragmentTimer = window.setTimeout(() => {
    if (fadeMs > 0) {
      rampFragment(0, fadeMs / 1000);
      fragmentTimer = window.setTimeout(() => stopFragment(), fadeMs);
    } else stopFragment();
  }, ms - fadeMs);
}

function metadataOf(el: HTMLAudioElement): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      el.removeEventListener("loadedmetadata", done);
      el.removeEventListener("error", done);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, 5000);
    el.addEventListener("loadedmetadata", done);
    el.addEventListener("error", done);
  });
}

/**
 * Сыграть кусок трека: с `startSec` в течение `lengthSec` (0 — до конца), с плавным началом и
 * затуханием. Фоновая музыка на это время встаёт на паузу. false — браузер не дал включить звук.
 */
export async function playFragment(url: string, startSec: number, lengthSec: number, options: FragmentOptions = {}): Promise<boolean> {
  if (!soundReady()) return false;
  const el = fragmentElement();
  if (!el) return false;
  window.clearTimeout(fragmentTimer);
  fragmentPaused = false;
  if (player && !player.paused) {
    resumeAfterFragment = true;
    player.pause();
  }
  if (el.src !== url) el.src = url;
  const fadeIn = options.fadeIn ?? 0;
  rampFragment(fadeIn > 0 ? 0 : 1, 0);
  try {
    // Перемотка до загрузки описания файла не срабатывает (фрагмент играл бы с начала).
    if (el.readyState < 1) await metadataOf(el);
    el.currentTime = Math.max(0, startSec);
    await el.play();
  } catch {
    return false;
  }
  if (fadeIn > 0) rampFragment(1, fadeIn);
  scheduleEnd(lengthSec > 0 ? lengthSec * 1000 : 0, options.fadeOut ?? 0);
  el.onended = () => stopFragment();
  return true;
}

/**
 * Припев после верного ответа: переход от фрагмента — сразу, склейкой (короткое затухание и
 * плавный вход) или отбивкой (звук «верно», потом припев).
 */
export async function playChorus(url: string, startSec: number, lengthSec: number, join: "cut" | "cross" | "sting"): Promise<boolean> {
  const playing = fragmentEl !== null && !fragmentEl.paused && !fragmentPaused;
  if (join === "cross" && playing) {
    rampFragment(0, 0.6);
    await new Promise((r) => window.setTimeout(r, 600));
  } else if (join === "sting") {
    silenceFragment();
    playSound("correct");
    await new Promise((r) => window.setTimeout(r, 700));
  }
  return playFragment(url, startSec, lengthSec, { fadeIn: join === "cut" ? 0 : 1, fadeOut: 3 });
}

/** Пауза фрагмента, пока гость отвечает: остаток доиграет `resumeFragment`. */
export function pauseFragment(): void {
  if (!fragmentEl || fragmentEl.paused || fragmentPaused) return;
  window.clearTimeout(fragmentTimer);
  if (fragmentLeft > 0) fragmentLeft = Math.max(0, fragmentLeft - (performance.now() - fragmentStartedAt));
  fragmentPaused = true;
  fragmentEl.pause();
}

/** Продолжить фрагмент после паузы (ответ неверный — играем дальше). */
export function resumeFragment(): void {
  if (!fragmentEl || !fragmentPaused) return;
  fragmentPaused = false;
  rampFragment(1, 0.3);
  void fragmentEl.play().catch(() => undefined);
  if (fragmentLeft > 0) scheduleEnd(fragmentLeft, fragmentFadeOut);
}

/** Заглушить фрагмент, не возвращая фоновую музыку. */
function silenceFragment(): void {
  window.clearTimeout(fragmentTimer);
  resumeAfterFragment = false;
  fragmentPaused = false;
  fragmentEl?.pause();
}

/** Где сейчас играет фрагмент: секунда трека или null (не играет). Нужна караоке-строкам. */
export function fragmentTime(): number | null {
  if (!fragmentEl || fragmentEl.paused || fragmentPaused) return null;
  return fragmentEl.currentTime;
}

/**
 * Громкость фрагмента без перезапуска: «играет и после ответа» — плавно на 60% (решение владельца 27 октября 2026).
 * Остаток фрагмента доиграет как шёл.
 */
export function fragmentLevel(to: number, seconds: number): void {
  rampFragment(Math.max(0, Math.min(1, to)), seconds);
}

/** Плавно заглушить фрагмент и остановить (название показали — песня не обрывается резко). */
export function fadeOutFragment(seconds: number): void {
  if (!fragmentEl || fragmentEl.paused) return;
  window.clearTimeout(fragmentTimer);
  rampFragment(0, seconds);
  fragmentTimer = window.setTimeout(() => stopFragment(), seconds * 1000);
}

export function stopFragment(): void {
  window.clearTimeout(fragmentTimer);
  fragmentPaused = false;
  fragmentEl?.pause();
  if (resumeAfterFragment) {
    resumeAfterFragment = false;
    void player?.play().catch(() => undefined);
  }
}
