import { leaderboardAdditions, scoringParticipants } from "../../core/leaderboard";
import { answersMark, resultKey } from "../../core/session";
import type { Answer, Participant, Session, SessionChange, SessionState } from "../../data/types";
import type { PreviewDriver } from "../preview";

export const directions = ["L", "T", "R", "F"] as const;
export type Tilt = (typeof directions)[number];
export type Profile = "tilt" | "tap";
export type Input = Tilt | null;
export const words = { L: "Влево", T: "К себе", R: "Вправо", F: "От себя" };
export type Settings = { rounds: number; price: number; pace: number; seconds: number; profile: Profile };
export interface Reply {
  profile: Profile;
  moves: Input[];
  interrupted: boolean;
}
export interface Row {
  pid: string;
  hit: number;
  delta: number;
  issue: boolean;
}
export interface Round {
  kind: "memory";
  number: number;
  pattern: Tilt[];
  seats: string[];
  phase: "show" | "play" | "pause" | "score";
  settings: Settings;
  rows: Row[];
}
const obj = (x: unknown): Record<string, unknown> =>
  typeof x === "object" && x && !Array.isArray(x) ? (x as Record<string, unknown>) : {};
const clamp = (x: unknown, min: number, max: number, d: number) =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : d;
const isTilt = (v: unknown): v is Tilt => directions.some((d) => v === d);
export function parse(raw?: unknown): Settings {
  const x = obj(raw);
  return {
    rounds: clamp(x.rounds, 3, 9, 3),
    price: clamp(x.price, 10, 1000, 100),
    pace: clamp(x.pace, 750, 2500, 1300),
    seconds: clamp(x.seconds, 2, 6, 3),
    profile: x.profile === "tap" ? "tap" : "tilt",
  };
}
export function read(raw: unknown): Round | null {
  const r = obj(raw);
  if (
    r.kind !== "memory" ||
    !["show", "play", "pause", "score"].includes(String(r.phase)) ||
    !Array.isArray(r.pattern) ||
    r.pattern.length < 3 ||
    r.pattern.length > 5 ||
    !r.pattern.every(isTilt) ||
    !Array.isArray(r.seats) ||
    !r.seats.every((s) => typeof s === "string") ||
    !Number.isInteger(r.number) ||
    !Array.isArray(r.rows) ||
    !r.rows.every(
      (o) =>
        o &&
        typeof o.pid === "string" &&
        Number.isInteger(o.hit) &&
        Number.isInteger(o.delta) &&
        o.delta >= 0 &&
        o.delta <= 1000 &&
        typeof o.issue === "boolean",
    )
  )
    return null;
  return {
    kind: "memory",
    phase: r.phase as Round["phase"],
    number: clamp(r.number, 1, 9, 1),
    seats: r.seats,
    rows: r.rows,
    settings: parse(r.settings),
    pattern: r.pattern,
  };
}
export function replyOf(v: unknown, r: Round): Reply | null {
  const x = obj(v);
  if (
    x.profile !== r.settings.profile ||
    typeof x.interrupted !== "boolean" ||
    !Array.isArray(x.moves) ||
    x.moves.length !== r.pattern.length ||
    !x.moves.every((d) => d === null || isTilt(d)) ||
    Object.keys(x).some((k) => !["profile", "moves", "interrupted"].includes(k))
  )
    return null;
  return { moves: x.moves, interrupted: x.interrupted, profile: r.settings.profile };
}
export const introMs = 1200;
export const showMs = (r: Round) => introMs + r.pattern.length * r.settings.pace + 450;
export const answerMs = (r: Round) => introMs + r.pattern.length * r.settings.seconds * 1000;
export function slotAt(r: Round, elapsed: number) {
  return Math.max(
    -1,
    Math.min(
      r.pattern.length,
      Math.floor((elapsed - introMs) / (r.phase === "show" ? r.settings.pace : r.settings.seconds * 1000)),
    ),
  );
}
export function accepts(state: SessionState, pid: string, value: unknown, now: number) {
  const r = read(state.result);
  if (!r || r.phase !== "play" || state.stage !== "question" || state.startedAt === null || !r.seats.includes(pid))
    return false;
  const v = replyOf(value, r);
  const elapsed = now - state.startedAt;
  // A phone sends a single answer in the last slot or shortly after the final beep.
  return (
    !!v &&
    elapsed >= 0 &&
    elapsed <= answerMs(r) + 2500 &&
    (v.interrupted || elapsed >= answerMs(r) - 1000 * r.settings.seconds - 250)
  );
}
export function generate(length: number, previous: Tilt[] = [], random = Math.random): Tilt[] {
  const pattern: Tilt[] = [];
  for (let i = 0; i < length; i++) {
    const choices = directions.filter((d) => d !== pattern.at(-1) && (i !== 0 || d !== previous[0]));
    pattern.push(choices[Math.floor(random() * choices.length)] ?? choices[0]!);
  }
  return pattern;
}
function checked(s: Session, change: SessionChange): SessionChange {
  const { step, stage, result, phase } = s.state;
  return { ...change, expect: { phase, step, stage, result: resultKey(result), ...change.expect } };
}
export function begin(s: Session, participants: Participant[], settings: Settings, random = Math.random): SessionChange {
  const last = read(s.state.result),
    paused = last?.phase === "pause";
  if (s.state.phase !== "playing" || !(s.state.stage === "ready" || paused || last?.phase === "score"))
    throw Error("Сначала завершите попытку");
  const number = paused ? last.number : (last?.number ?? 0) + 1;
  if (number > settings.rounds) throw Error("Все раунды сыграны");
  const seats = scoringParticipants(participants, s.playMode).map((p) => p.id);
  if (!seats.length) throw Error("Ждём участников");
  const length = 3 + Math.floor(((number - 1) * 3) / settings.rounds);
  const result: Round = {
    kind: "memory",
    phase: "show",
    number,
    seats,
    settings,
    rows: [],
    pattern: generate(length, last?.pattern, random),
  };
  return checked(s, {
    leaderboard: leaderboardAdditions(s.leaderboard, participants, s.playMode),
    state: {
      step: s.state.step + 1,
      stage: "board",
      answered: 0,
      revealed: false,
      timeLimit: null,
      startedAt: "server",
      result,
    },
  });
}
export function openAnswer(s: Session): SessionChange {
  const r = read(s.state.result);
  if (!r || r.phase !== "show" || s.state.stage !== "board") throw Error("Показ уже закончен");
  return checked(s, {
    state: {
      stage: "question",
      startedAt: "server",
      timeLimit: Math.ceil(answerMs(r) / 1000) + 2,
      result: { ...r, phase: "play" },
    },
  });
}
export function evaluate(r: Round, step: number, answers: Answer[]): Row[] {
  const byId = new Map<string, Reply>();
  for (const a of answers) {
    if (a.step !== step || byId.has(a.pid)) continue;
    const v = replyOf(a.value, r);
    if (v) byId.set(a.pid, v);
  }
  return r.seats.map((pid) => {
    const v = byId.get(pid);
    if (!v || v.interrupted) return { pid, hit: 0, delta: 0, issue: true };
    const hit = r.pattern.filter((d, i) => d === v.moves[i]).length;
    return { pid, hit, delta: Math.round((hit * r.settings.price) / r.pattern.length), issue: false };
  });
}
export function finish(s: Session, answers: Answer[]): SessionChange {
  const r = read(s.state.result);
  if (!r || r.phase !== "play" || s.state.stage !== "question") throw Error("Зачёт уже закрыт");
  const rows = evaluate(r, s.state.step, answers);
  if (rows.some((row) => row.issue)) throw Error("Есть потеря данных. Повторите раунд или дождитесь ответа.");
  return checked(s, {
    state: { stage: "reveal", revealed: true, startedAt: null, timeLimit: null, result: { ...r, phase: "score", rows } },
    addScore: Object.fromEntries(rows.map((row) => [row.pid, row.delta])),
    expect: { answers: answersMark(s.state.step, answers) },
  });
}
export function pause(s: Session): SessionChange {
  const r = read(s.state.result);
  if (!r || r.phase === "pause" || s.state.stage === "podium" || s.state.phase !== "playing")
    throw Error("Раунд уже закрыт");
  return checked(s, {
    ...(r.phase === "score" ? { addScore: Object.fromEntries(r.rows.map((x) => [x.pid, -x.delta])) } : {}),
    state: {
      stage: "board",
      revealed: false,
      answered: 0,
      timeLimit: null,
      startedAt: null,
      result: { ...r, phase: "pause", rows: [] },
    },
  });
}
export const preview: PreviewDriver<Settings> = ({ session: s, participants, content, answers }) => {
  const r = read(s.state.result);
  if (!r || r.phase === "score")
    return r && r.number >= 3 ? null : { label: "Показ цепочки", change: begin(s, participants, content, () => 0.46) };
  if (r.phase === "show") return { label: "Игроки повторяют", change: openAnswer(s) };
  if (r.phase !== "play") return null;
  if (!answers.length)
    return {
      label: "Получены ответы",
      answers: r.seats.map((pid, i) => ({
        pid,
        value: { profile: r.settings.profile, interrupted: false, moves: r.pattern.map((d, k) => (k < i ? null : d)) },
      })),
    };
  return { label: "Очки за цепочку", change: finish(s, answers) };
};
