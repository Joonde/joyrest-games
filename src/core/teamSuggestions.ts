import type { Session } from "../data/types";
import { snapshotContent } from "./games";
import { parseContent } from "../mechanics/quiz/content";
import { parseMillionaire } from "../mechanics/millionaire/content";
import { parseMillionaireResult, questionOf } from "../mechanics/millionaire/logic";
import { parseSurvival } from "../mechanics/survival/content";
import { parseSurvivalResult, roundOf } from "../mechanics/survival/logic";
import { cleanNumber } from "../mechanics/wager/content";
import { parseWagerResult } from "../mechanics/wager/logic";

type SuggestionSession = Pick<Session, "mechanic" | "gameSnapshot" | "state">;
export type SuggestionRule =
  | { kind: "choice" | "order" | "bet"; options: string[]; unavailable?: number[] }
  | { kind: "words" | "pictures"; max: number }
  | { kind: "text" | "number" };

export type SuggestionValue = number | string | string[] | number[] | { slot: number; stake: number };
export interface TeamSuggestions {
  count: number;
  total: number;
  options: { value: SuggestionValue; count: number }[];
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Разрешение привязано к точному шагу и команде, включая вспомогательные режимы вопроса. */
export function suggestionRule(session: SuggestionSession, teamId: string): SuggestionRule | null {
  const { state, mechanic } = session;
  if (state.phase !== "playing" || state.stage !== "question" || state.revealed) return null;
  const raw = snapshotContent(session.gameSnapshot);
  if (mechanic === "quiz") {
    const question = parseContent(raw).questions[state.step];
    if (!question) return null;
    switch (question.kind) {
      case "choice":
      case "speed": return { kind: "choice", options: question.options };
      case "order": return { kind: "order", options: question.options };
      case "open": return { kind: "text" };
      case "number": return { kind: "number" };
      case "pictures": return { kind: "pictures", max: question.pictures?.length ?? 0 };
    }
    return null;
  }
  if (mechanic === "millionaire") {
    const result = parseMillionaireResult(state.result);
    if (result.mode !== "question" || result.locked || result.turn !== teamId) return null;
    const question = questionOf(parseMillionaire(raw), result);
    return question ? { kind: "choice", options: question.options, unavailable: result.removed } : null;
  }
  if (mechanic === "hundred" && object(state.result).mode === "hall") return { kind: "words", max: 3 };
  if (mechanic === "survival") {
    const result = parseSurvivalResult(state.result);
    if (result.phase !== "war" || !(teamId in result.bets) || result.freed.includes(teamId)) return null;
    const round = roundOf(parseSurvival(raw), result);
    if (round?.kind === "choice") return { kind: "choice", options: round.options };
    if (round?.kind === "open") return { kind: "text" };
  }
  if (mechanic === "wager") {
    const result = parseWagerResult(state.result);
    if (result.mode === "guess") return { kind: "number" };
    if (result.mode === "bet") return { kind: "bet", options: ["Меньше всех", ...result.slots.map((slot) => String(slot.value))] };
  }
  return null;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return clean.length <= 120 ? clean : null;
}

export function suggestionValue(rule: SuggestionRule, value: unknown): SuggestionValue | null {
  switch (rule.kind) {
    case "number": return typeof value === "number" ? cleanNumber(value) : null;
    case "text": return text(value) || null;
    case "choice":
      return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < rule.options.length && !rule.unavailable?.includes(value) ? value : null;
    case "order":
      return Array.isArray(value) && value.length === rule.options.length && new Set(value).size === value.length
        && value.every((i) => typeof i === "number" && Number.isInteger(i) && i >= 0 && i < rule.options.length) ? value : null;
    case "pictures":
    case "words": {
      if (!Array.isArray(value) || value.length > rule.max || (rule.kind === "pictures" && value.length !== rule.max)) return null;
      const entries = value.map(text);
      if (!entries.some(Boolean) || entries.some((entry) => entry === null)) return null;
      return rule.kind === "words" ? [...new Set(entries.filter((entry): entry is string => Boolean(entry)))] : entries as string[];
    }
    case "bet": {
      const { slot, stake } = object(value);
      return typeof slot === "number" && Number.isInteger(slot) && slot >= -1 && slot < rule.options.length - 1
        && typeof stake === "number" && Number.isInteger(stake) && stake > 0 && stake <= 100000 ? { slot, stake } : null;
    }
  }
}

export function aggregateSuggestions(rule: SuggestionRule, values: readonly unknown[], total: number): TeamSuggestions {
  const options = new Map<string, TeamSuggestions["options"][number]>();
  let count = 0;
  for (const raw of values) {
    const value = suggestionValue(rule, raw);
    if (value === null) continue;
    count++;
    // Каждое слово — отдельное предложение. В пределах одного телефона совпадение учитывается один раз.
    const entries = rule.kind === "words" && Array.isArray(value) ? value : [value];
    const unique = new Set<string>();
    for (const entry of entries) {
      const key = JSON.stringify(entry).toLocaleLowerCase("ru");
      if (unique.has(key)) continue;
      unique.add(key);
      const group = options.get(key);
      if (group) group.count++;
      else options.set(key, { value: entry, count: 1 });
    }
  }
  return { count, total, options: [...options.values()].sort((a, b) => b.count - a.count) };
}
