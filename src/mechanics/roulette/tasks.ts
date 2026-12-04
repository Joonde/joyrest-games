import { normalizeAnswer } from "../quiz/normalize";
import { parseGuess, parseOrder } from "../quiz/logic";
import type { Answer, Leaderboard, Participant, SessionState } from "../../data/types";
import { LIMITS, type RouletteTask } from "./content";
import type { RouletteResult } from "./logic";

export type TaskAnswer = number | string | string[] | { choices: number[] } | { order: number[] } |
  { guess: number } | { buzz: true } | { rate: number } | { vote: string } | { opponent: string };

export const automaticTask = (task: RouletteTask): boolean =>
  ["choice", "open", "order", "pictures", "speed", "number"].includes(task.kind);

export function activeTeams(order: readonly string[], board: Leaderboard): string[] {
  return order.filter((id) => board[id]?.kind === "team");
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function acceptsTaskAnswer(task: RouletteTask, r: RouletteResult, order: readonly string[], team: string, personal: boolean, value: unknown): boolean {
  const turn = r.turn?.team;
  if (r.choosingRisk || !turn || !order.includes(turn) || !order.includes(team)) return false;
  const fields = asRecord(value);
  if (task.kind === "battle") {
    if (r.choosingOpponent && !personal && turn === team) {
      return typeof fields.opponent === "string" && fields.opponent !== turn && order.includes(fields.opponent);
    }
    return !!r.opponent && order.includes(r.opponent) && team !== turn && team !== r.opponent &&
      (task.judge === "hall" ? personal : task.judge === "captains" && !personal) &&
      (fields.vote === turn || fields.vote === r.opponent);
  }
  if (personal) return false;
  if (task.kind === "dance" || task.kind === "karaoke") return task.rate === "captains" && team !== turn &&
    typeof fields.rate === "number" && Number.isInteger(fields.rate) && fields.rate >= 1 && fields.rate <= 5;
  if (task.kind === "speed" || task.kind === "choice") {
    if (task.kind === "speed") return validIndex(value, task.options.length);
    if (team !== turn) return false;
    return multipleChoice(task) ? Array.isArray(fields.choices) && fields.choices.length > 0 &&
      new Set(fields.choices).size === fields.choices.length && fields.choices.every((i) => validIndex(i, task.options.length))
      : validIndex(value, task.options.length);
  }
  if (task.kind === "number") return parseGuess(value) !== null;
  if (task.kind === "buzz") return fields.buzz === true;
  if (team !== turn) return false;
  if (task.kind === "order") return parseOrder(value, task.options.length) !== null;
  if (task.kind === "open") return isAnswerText(value);
  return task.kind === "pictures" && Array.isArray(value) && value.length === task.pictures.length &&
    value.every((text) => text === "" || isAnswerText(text)) && value.some(isAnswerText);
}

function isAnswerText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= LIMITS.answer;
}

function validIndex(value: unknown, length: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < length;
}

export const multipleChoice = (task: RouletteTask): boolean => task.correct.length > 1 && task.choiceMode === "all";

export type AnswerSlot = "team" | "personal";

export function taskAnswerSlot(task: RouletteTask, r: RouletteResult, order: readonly string[], team: string, captain: boolean): AnswerSlot | null {
  const turn = r.turn?.team;
  if (!turn || !order.includes(turn) || !order.includes(team)) return null;
  if (task.kind === "battle") {
    if (r.choosingOpponent) return captain && team === turn ? "team" : null;
    if (!r.opponent || !order.includes(r.opponent) || team === turn || team === r.opponent) return null;
    if (task.judge === "hall") return "personal";
    return task.judge === "captains" && captain ? "team" : null;
  }
  if (!captain) return null;
  if (task.kind === "dance" || task.kind === "karaoke") return task.rate === "captains" && team !== turn ? "team" : null;
  if (task.kind === "speed" || task.kind === "number" || task.kind === "buzz") return "team";
  return automaticTask(task) && team === turn ? "team" : null;
}

export function validTaskAnswers(task: RouletteTask, r: RouletteResult, state: SessionState, order: readonly string[], answers: readonly Answer[], participants: readonly Participant[] = []): Answer[] {
  const personal = task.kind === "battle" && task.judge === "hall" && !r.choosingOpponent;
  const members = new Map(personal ? participants.filter((p) => p.kind === "player" && p.teamId).map((p) => [p.id, p.teamId!]) : []);
  return answers.filter((a) => {
    const team = personal ? members.get(a.pid) : a.pid;
    return a.step === state.step && (state.startedAt === null || (a.submittedAt !== null && a.submittedAt >= state.startedAt)) &&
      !!team && acceptsTaskAnswer(task, r, order, team, personal, a.value);
  });
}

function matches(value: unknown, expected: readonly string[]): boolean {
  if (!isAnswerText(value)) return false;
  const key = normalizeAnswer(value);
  return key.length > 0 && expected.some((item) => normalizeAnswer(item) === key);
}

export const roundScore = (points: number): number => Math.sign(points) * Math.round(Math.abs(points));

/** Р-20. Время остановок не должно уменьшать относительную скорость гостя. */
function activeMilliseconds(from: number, until: number, pauses: NonNullable<RouletteResult["pauses"]>): number {
  const paused = pauses.reduce((ms, p) => ms + Math.max(0, Math.min(p.to, until) - Math.max(p.from, from)), 0);
  return Math.max(0, until - from - paused);
}

export function taskScores(task: RouletteTask, r: RouletteResult, state: SessionState, order: readonly string[], answers: readonly Answer[], rounded = true): Record<string, number> {
  const round = (points: number) => rounded ? roundScore(points) : points;
  const valid = validTaskAnswers(task, r, state, order, answers);
  const pts = task.points;
  if (task.kind === "number" && task.numberAnswer !== null) {
    const target = task.numberAnswer;
    const guesses = valid.map((a) => ({
      pid: a.pid, difference: Math.round(Math.abs(parseGuess(a.value)! - target) * 1000),
      exact: Math.abs(parseGuess(a.value)! - target) < 1e-9,
    }));
    return Object.fromEntries(guesses.map((a) => {
      // При равенстве места 1, 1, 3. Считаем игроков впереди, а не разные расстояния.
      const place = guesses.filter((other) => other.difference < a.difference).length;
      const share = (task.scoring === "closest" ? [1] : [1, .6, .3])[place] ?? 0;
      return [a.pid, round(pts * share * (a.exact ? 1.5 : 1))];
    }));
  }
  if (task.kind === "speed") {
    const correct = valid.filter((a) => task.correct.includes(a.value as number));
    if (correct.length === 0) return {};
    if (state.startedAt === null || state.timeLimit === null) return Object.fromEntries(correct.map((a) => [a.pid, pts]));
    const start = state.startedAt;
    const pauses = r.pauses ?? [];
    const limit = activeMilliseconds(start, start + state.timeLimit * 1000, pauses);
    const times = correct.map((a) => Math.min(limit, activeMilliseconds(start, a.submittedAt!, pauses)));
    const best = Math.min(...times);
    return Object.fromEntries(correct.map((a, i) => [a.pid, round(pts * (1 - .5 * (times[i]! - best) / Math.max(1, limit - best)))]));
  }
  const answer = valid[0];
  if (!answer) return {};
  let share = 0;
  if (task.kind === "choice") {
    const chosen = multipleChoice(task) ? asRecord(answer.value).choices as number[] : [answer.value as number];
    share = (multipleChoice(task) ? chosen.length === task.correct.length && chosen.every((i) => task.correct.includes(i))
      : task.correct.includes(chosen[0]!)) ? 1 : 0;
  } else if (task.kind === "open") share = matches(answer.value, task.answers) ? 1 : 0;
  else if (task.kind === "order") {
    const hits = parseOrder(answer.value, task.options.length)!.filter((v, i) => v === i).length;
    share = task.partial ? hits / task.options.length : Number(hits === task.options.length);
  } else if (task.kind === "pictures") {
    const values = answer.value as string[];
    share = task.pictures.filter((picture, i) => matches(values[i], picture.answers)).length / task.pictures.length;
  }
  return { [answer.pid]: round(pts * share) };
}

export function ratingScore(task: RouletteTask, r: RouletteResult, state: SessionState, order: readonly string[], list: readonly Answer[], rounded = true): number {
  const rates = validTaskAnswers(task, r, state, order, list).map((a) => asRecord(a.value).rate as number);
  const score = rates.length ? task.points * rates.reduce((sum, rate) => sum + rate, 0) / (5 * rates.length) : 0;
  return rounded ? roundScore(score) : score;
}

export function battleVotes(task: RouletteTask, r: RouletteResult, state: SessionState, order: readonly string[], list: readonly Answer[], participants: readonly Participant[]): Record<string, number> {
  const votes = validTaskAnswers(task, r, state, order, list, participants);
  const pair = [r.turn?.team, r.opponent].filter((team): team is string => !!team);
  return Object.fromEntries(pair.map((team) => [team, votes.filter((a) => asRecord(a.value).vote === team).length]));
}
