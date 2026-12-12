import { leaderboardAdditions, scoringParticipants } from "../../core/leaderboard";
import { answersMark, resultKey } from "../../core/session";
import type { Answer, Participant, Session, SessionChange, SessionState } from "../../data/types";
import type { PreviewDriver } from "../preview";

export const clips = [
  { id: "F01", name: "Первый ритм", duration: 24, stops: [5, 12, 19], bpm: 120 },
  { id: "F02", name: "Лёгкая волна", duration: 27, stops: [4, 11, 16, 23], bpm: 105 },
  { id: "F03", name: "Фанк", duration: 30, stops: [5, 10, 18, 26], bpm: 110 },
  { id: "F04", name: "Электро", duration: 35, stops: [6, 14, 20, 25, 31], bpm: 126 },
  { id: "F05", name: "До финала", duration: 40, stops: [5, 12, 17, 23, 29, 36], bpm: 132 },
];
export const heroes = { iskra: "Искра", joy: "Джой", neon: "Neon" } as const;
export type Hero = keyof typeof heroes;
export type Settings = {
  dance?: boolean;
  take?: number;
  hero: Hero;
  profile: "sensor" | "tap";
  first: number;
  rounds: number;
  price: number;
};
export type Mark = "hit" | "moved" | "still" | "lost";
export type Reply = { profile: Settings["profile"]; marks: Mark[] };
export type Row = { pid: string; marks: Mark[]; delta: number; hit: number };
export type Round = {
  kind: "freeze";
  phase: "play" | "score" | "pause";
  number: number;
  settings: Settings;
  seats: string[];
  slots: number[];
  rows: Row[];
};
export const labels: Record<Mark, string> = {
  hit: "Зачёт",
  moved: "Движение",
  still: "Не было движения до стопа",
  lost: "Нет сигнала",
};
const obj = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const clamp = (x: unknown, lo: number, hi: number, d: number) =>
  typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : d;
export function parse(raw?: unknown): Settings {
  const x = obj(raw);
  return {
    ...(x.dance === true && (x.hero === "joy" || x.hero === "iskra")
      ? { dance: true, take: clamp(x.take, 0, 3, 0) }
      : {}),
    // A snapshot from before the selector must still show Neon.
    hero: x.hero === "joy" || x.hero === "iskra" ? x.hero : "neon",
    profile: x.profile === "tap" ? "tap" : "sensor",
    first: clamp(x.first, 0, clips.length - 1, 0),
    rounds: clamp(x.rounds, 1, clips.length, 1),
    price: clamp(x.price, 10, 1000, 150),
  };
}
// A take is chosen once at launch, then shared by the host, screen and phones.
export const dances = [
  { id: "D01", name: "Шаг за шагом", duration: 35, bpm: 112, stops: [9, 19, 29], moves: [0, 1, 2, 0, 3, 4, 1, 5] },
  { id: "D02", name: "По волнам", duration: 36, bpm: 116, stops: [8, 16, 24, 32], moves: [2, 0, 4, 1, 3, 0, 2, 5] },
  { id: "D03", name: "Лови ритм", duration: 38, bpm: 120, stops: [8, 17, 26, 34], moves: [3, 0, 1, 5, 4, 2, 3, 1] },
  { id: "D04", name: "Мягкий грув", duration: 34, bpm: 108, stops: [8, 18, 29], moves: [4, 0, 2, 1, 0, 4, 5, 3] },
  { id: "D05", name: "Все вместе", duration: 37, bpm: 124, stops: [9, 16, 24, 33], moves: [0, 2, 5, 3, 4, 1, 2, 0] },
];
export const cues = ["Шаг в сторону", "Руки вверх", "Тянись вбок", "Пружинка", "Поворот плеч", "Выше колени"];
export function choreography(index: number, beats: number) {
  const moves = dances[index]!.moves;
  const i = Math.floor(beats / 8) % moves.length;
  return {
    style: moves[i]!,
    next: moves[(i + 1) % moves.length]!,
    soon: beats % 8 >= 6,
    frame: Math.floor(beats * 12) % 48,
  };
}
export function clipFor(c: Settings, n = 1) {
  const index = (c.first + n - 1) % clips.length;
  if (!c.dance) return clips[index]!;
  const song = dances[index]!;
  const offsets = [
    [0, 0, 0, 0],
    [1, -1, 0.5, -0.5],
    [-0.5, 1, -1, 0.5],
    [0.5, -0.5, 1, 0],
  ][c.take ?? 0]!;
  return { ...song, stops: song.stops.map((s, i) => s + offsets[i]!) };
}
const validMarks = (a: unknown, len: number): a is Mark[] =>
  Array.isArray(a) && a.length === len && a.every((k) => typeof k === "string" && Object.hasOwn(labels, k));
export function read(raw: unknown): Round | null {
  const x = obj(raw),
    settings = parse(x.settings);
  if (
    x.kind !== "freeze" ||
    !(x.phase === "play" || x.phase === "pause" || x.phase === "score") ||
    typeof x.number !== "number" ||
    !Number.isInteger(x.number) ||
    x.number < 1 ||
    x.number > settings.rounds
  )
    return null;
  const n = clipFor(settings, x.number).stops.length;
  if (
    !Array.isArray(x.seats) ||
    !x.seats.length ||
    x.seats.some((v) => typeof v !== "string") ||
    !Array.isArray(x.slots) ||
    !x.slots.length ||
    x.slots.some((v, i, a) => !Number.isInteger(v) || v < 0 || v >= n || (i > 0 && a[i - 1] >= v)) ||
    !Array.isArray(x.rows) ||
    x.rows.some(
      (row) =>
        !row ||
        typeof row.pid !== "string" ||
        !validMarks(row.marks, n) ||
        !Number.isInteger(row.hit) ||
        !Number.isInteger(row.delta) ||
        row.delta < 0 ||
        row.delta > settings.price,
    )
  )
    return null;
  return { kind: "freeze", settings, number: x.number, phase: x.phase, seats: x.seats, slots: x.slots, rows: x.rows };
}
export const prep = 3000,
  grace = 500,
  hold = 1500;
export function timeline(r: Round) {
  const clip = clipFor(r.settings, r.number),
    partial = clip.stops.length !== r.slots.length;
  const stops = partial ? r.slots.map((_, i) => 4000 + i * 6000) : clip.stops.map((t) => t * 1000);
  return { clip, stops, partial, duration: partial ? stops.at(-1)! + 3000 : clip.duration * 1000 };
}
export function moment(r: Round, ms: number) {
  const { stops, duration, clip } = timeline(r);
  const at = stops.findIndex((t) => ms < t + grace + hold),
    stop = stops[at] ?? Infinity;
  const mode = ms < 0 ? "ready" : ms >= duration ? "done" : ms < stop ? "move" : ms < stop + grace ? "react" : "hold";
  const music =
    Math.max(0, Math.min(duration, ms)) - stops.reduce((n, t) => n + Math.min(grace + hold, Math.max(0, ms - t)), 0);
  return { mode, at, stop, duration, music, clip, ms };
}
export const elapsed = (s: Session, now: number) => now - (s.state.startedAt ?? now) - prep;
export const total = (r: Round) => timeline(r).duration + prep;
export function replyOf(v: unknown, r: Round): Reply | null {
  const x = obj(v);
  if (
    x.profile !== r.settings.profile ||
    !validMarks(x.marks, r.slots.length) ||
    Object.keys(x).some((k) => k !== "marks" && k !== "profile")
  )
    return null;
  return { profile: r.settings.profile, marks: x.marks };
}
export function accepts(st: SessionState, pid: string, v: unknown, now: number) {
  const r = read(st.result);
  if (
    !r ||
    st.phase !== "playing" ||
    st.stage !== "question" ||
    st.revealed ||
    r.phase !== "play" ||
    st.startedAt === null ||
    !r.seats.includes(pid) ||
    !replyOf(v, r)
  )
    return false;
  const dt = now - st.startedAt - total(r);
  return dt >= -200 && dt <= 4500;
}
function guard(s: Session, change: SessionChange): SessionChange {
  const { phase, stage, step, result } = s.state;
  return { ...change, expect: { phase, stage, step, result: resultKey(result), ...change.expect } };
}
function active(s: Session, round: Round): SessionChange {
  return guard(s, {
    state: {
      stage: "question",
      step: s.state.step + 1,
      startedAt: "server",
      revealed: false,
      answered: 0,
      timeLimit: Math.ceil(total(round) / 1000) + 2,
      result: round,
    },
  });
}
export function begin(s: Session, participants: Participant[], c: Settings): SessionChange {
  const old = read(s.state.result);
  if (
    s.state.phase !== "playing" ||
    !(
      s.state.stage === "ready" ||
      (old?.phase === "pause" && s.state.stage === "board") ||
      (old?.phase === "score" && s.state.stage === "reveal")
    )
  )
    throw Error("Идёт другой раунд");
  const number = old?.phase === "pause" ? old.number : (old?.number ?? 0) + 1;
  const seats = scoringParticipants(participants, s.playMode).map((p) => p.id);
  if (!seats.length || number > c.rounds) throw Error("Нет участников или раундов");
  if (c.dance) {
    const take =
      old?.phase === "pause"
        ? (old.settings.take ?? 0)
        : ((old?.settings.take ?? 3) + 1 + Math.floor(Math.random() * 3)) % 4;
    c = { ...c, take };
  }
  const slots = clipFor(c, number).stops.map((_, i) => i);
  return {
    ...active(s, { kind: "freeze", settings: c, number, slots, seats, rows: [], phase: "play" }),
    leaderboard: leaderboardAdditions(s.leaderboard, participants, s.playMode),
  };
}
export function evaluate(r: Round, step: number, answers: Answer[]): Row[] {
  const replies = new Map<string, Reply>();
  for (const a of answers) {
    if (a.step !== step || replies.has(a.pid)) continue;
    const v = replyOf(a.value, r);
    if (v) replies.set(a.pid, v);
  }
  return r.seats.map((pid) => {
    const marks: Mark[] =
      r.rows.find((x) => x.pid === pid)?.marks.slice() ?? clipFor(r.settings, r.number).stops.map(() => "lost");
    r.slots.forEach((index, i) => {
      marks[index] = replies.get(pid)?.marks[i] ?? "lost";
    });
    const hit = marks.filter((x) => x === "hit").length;
    return { pid, marks, hit, delta: marks.includes("lost") ? 0 : Math.round((hit * r.settings.price) / marks.length) };
  });
}
export function missing(rows: Row[]) {
  return (rows[0]?.marks ?? []).flatMap((_, i) => (rows.some((row) => row.marks[i] === "lost") ? [i] : []));
}
function current(s: Session) {
  const r = read(s.state.result);
  if (s.state.phase !== "playing" || s.state.stage !== "question" || !r || r.phase !== "play")
    throw Error("Попытка закрыта");
  return r;
}
export function retryLost(s: Session, answers: Answer[], now: number) {
  const r = current(s),
    rows = evaluate(r, s.state.step, answers),
    slots = missing(rows);
  if (!slots.length || s.state.startedAt === null || now < s.state.startedAt + total(r))
    throw Error("Дождитесь ответов");
  const change = active(s, { ...r, slots, rows });
  return { ...change, expect: { ...change.expect, answers: answersMark(s.state.step, answers) } };
}
export function finish(s: Session, answers: Answer[]) {
  const r = current(s),
    rows = evaluate(r, s.state.step, answers);
  if (missing(rows).length) throw Error("Нет данных");
  return guard(s, {
    state: {
      stage: "reveal",
      revealed: true,
      startedAt: null,
      timeLimit: null,
      result: { ...r, phase: "score", rows },
    },
    addScore: Object.fromEntries(rows.map((x) => [x.pid, x.delta])),
    expect: { answers: answersMark(s.state.step, answers) },
  });
}
export function pause(s: Session) {
  const r = read(s.state.result);
  if (!r || r.phase === "pause" || s.state.phase !== "playing" || s.state.stage === "podium")
    throw Error("Повтор недоступен");
  return guard(s, {
    ...(r.phase === "score" ? { addScore: Object.fromEntries(r.rows.map((x) => [x.pid, -x.delta])) } : {}),
    state: {
      stage: "board",
      answered: 0,
      revealed: false,
      timeLimit: null,
      startedAt: null,
      result: { ...r, phase: "pause", rows: [] },
    },
  });
}
export const sample = (r: Round, i: number): Reply => ({
  profile: r.settings.profile,
  marks: r.slots.map((_, j) => (j < i ? "moved" : "hit")),
});
export const preview: PreviewDriver<Settings> = ({ session: s, participants, answers, content }) => {
  const r = read(s.state.result);
  if (!r) return { label: "Движение под музыку", change: begin(s, participants, content) };
  if (r.phase === "score") return null;
  if (!answers.length)
    return { label: "Сигналы остановки", answers: r.seats.map((pid, i) => ({ pid, value: sample(r, i) })) };
  return { label: "Итоги остановок", change: finish(s, answers) };
};
