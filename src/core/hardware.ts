/**
 * Физические кнопки «кто первый». Аппаратные адаптеры передают только источник и событие;
 * допустимость шага проверяет сервер по свежему состоянию, чтобы нельзя было ответить на обычный
 * вопрос, чужой разыгрыш или клетку, для которой отсчёт ещё не запущен.
 */
import type { SessionState } from "../data/types";

export type HardwareSource = "bluetooth" | "usb";
export type AnswerSource = "phone" | HardwareSource;

export interface HardwareBinding {
  id: string;
  sessionId: string;
  participantId: string;
  source: HardwareSource;
  hardwareId: string;
  alias: string;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function quizBuzzStep(snapshot: unknown, step: number): boolean {
  const content = record(record(snapshot).content);
  const questions = Array.isArray(content.questions) ? content.questions : [];
  return record(questions[step]).kind === "buzz";
}

/** Может ли этот участник нажать физическую кнопку именно на текущем шаге. */
export function canHardwareBuzz(mechanic: string | null, snapshot: unknown, state: SessionState, participantId: string): boolean {
  if (state.phase !== "playing" || state.stage !== "question" || state.revealed) return false;
  const result = record(state.result);
  if (mechanic === "quiz") return quizBuzzStep(snapshot, state.step);
  if (mechanic === "roulette") {
    if (result.mode === "spin") return record(result.turn).team === participantId;
    if (result.mode !== "task" || result.choosingRisk === true || !Array.isArray(result.order) || !result.order.includes(participantId)) return false;
    const spin = record(result.spin);
    const themes = record(record(snapshot).content).themes;
    const theme = Array.isArray(themes) ? themes.map(record).find((item) => item.id === spin.themeId) : undefined;
    return Array.isArray(theme?.tasks) && theme.tasks.some((task) => record(task).id === spin.taskId && record(task).kind === "buzz");
  }
  if (mechanic === "board") {
    if (result.mode !== "buzz" || result.armed !== true) return false;
    // «Кот в мешке»: отвечает только участник, которому передали кота и который сделал ставку.
    if (result.catStep === true && record(result.bets)[participantId] !== undefined && typeof record(result.bets)[participantId] !== "number") return false;
    if (result.catStep === true && !(Number(record(result.bets)[participantId]) > 0)) return false;
    return true;
  }
  if (mechanic === "hundred") {
    return result.mode === "face" && result.armed === true && Array.isArray(result.pair) && result.pair.includes(participantId);
  }
  return false;
}

/** На «Коте в мешке» и аукционе право ответа остаётся у назначенного участника. */
export function canTeamMemberBuzz(mechanic: string | null, snapshot: unknown, state: SessionState, teamId: string): boolean {
  if (mechanic === "roulette" || (mechanic === "board" && record(state.result).catStep === true)) return false;
  return canHardwareBuzz(mechanic, snapshot, state, teamId);
}
