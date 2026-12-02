import type { Session } from "../../data/types";
import { BONUS_EFFECTS, LIMITS, MAX_TEAMS, type BonusEffect, type RouletteTask } from "./content";
import type { RouletteResult, TurnInfo } from "./logic";
import { roundScore } from "./tasks";

export interface TeamEffect {
  id: number;
  team: string;
  kind: BonusEffect;
  status: "active" | "consumed" | "cancelled";
}

export function parseEffects(raw: unknown): TeamEffect[] {
  if (!Array.isArray(raw)) return [];
  const effects = new Map<number, TeamEffect>();
  for (const effect of raw) {
    if (!effect || !Number.isSafeInteger(effect.id) || effect.id < 1 ||
      typeof effect.team !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(effect.team) ||
      !BONUS_EFFECTS.includes(effect.kind) ||
      (effect.status !== "active" && effect.status !== "consumed" && effect.status !== "cancelled")) continue;
    effects.set(effect.id, { id: effect.id, team: effect.team, kind: effect.kind, status: effect.status });
  }
  return [...effects.values()].slice(-LIMITS.maxRounds * MAX_TEAMS * 2);
}

export function activeEffects(r: RouletteResult, kind: BonusEffect, team = r.turn?.team): TeamEffect[] {
  return r.effects.filter((effect) => effect.team === team && effect.kind === kind && effect.status === "active");
}

export function themeOptions(r: RouletteResult): string[] {
  const team = r.turn?.team;
  if (!team || activeEffects(r, "chooseTheme").length === 0) return [];
  return (r.choices[team]?.themes ?? []).filter((id) => r.sectors.includes(id));
}

export function spinThemeOf(value: unknown): string | undefined {
  return value !== null && typeof value === "object" && "themeId" in value && typeof value.themeId === "string"
    ? value.themeId : undefined;
}

export function riskOf(value: unknown): boolean | null {
  return value !== null && typeof value === "object" && "rouletteRisk" in value && typeof value.rouletteRisk === "boolean" &&
    Object.keys(value).length === 1 ? value.rouletteRisk : null;
}

function cancelMatching(effects: TeamEffect[], cancel: (team: string) => boolean): TeamEffect[] {
  return effects.map((effect) => effect.status === "active" && cancel(effect.team)
    ? { ...effect, status: "cancelled" } : effect);
}

export function cancelEffects(effects: TeamEffect[], board: Session["leaderboard"], finished = false): TeamEffect[] {
  return cancelMatching(effects, (team) => finished || board[team]?.kind !== "team");
}

export function cancelStoredEffects(result: unknown, cancel: (team: string) => boolean): Record<string, unknown> | null {
  if (!result || typeof result !== "object" || !("effects" in result)) return null;
  const effects = parseEffects(result.effects);
  if (!effects.some((effect) => effect.status === "active" && cancel(effect.team))) return null;
  return { ...result, effects: cancelMatching(effects, cancel) };
}

export function keepRecentEffects(effects: TeamEffect[]): TeamEffect[] {
  const recent = new Set(effects.filter((effect) => effect.status !== "active").slice(-12).map((effect) => effect.id));
  return effects.filter((effect) => effect.status === "active" || recent.has(effect.id));
}

export function consumeEffects(effects: TeamEffect[], used: readonly number[]): TeamEffect[] {
  return effects.map((effect) => used.includes(effect.id) && effect.status === "active"
    ? { ...effect, status: "consumed" } : effect);
}

export function restoreJudgedEffects(r: RouletteResult): TeamEffect[] {
  const undo = r.judged?.usedEffects ?? [];
  return r.effects.filter((effect) => effect.id !== r.turn?.n).map((effect) =>
    effect.status === "consumed" && undo.includes(effect.id) ? { ...effect, status: "active" } : effect);
}

export function scoreWithEffects(r: RouletteResult, task: RouletteTask, team: TurnInfo["team"],
  base: number, decision: "accepted" | "rejected" | "skipped" | "removed", balance: number): { score: number; used: number[] } {
  const pass = decision === "skipped" && base < 0 ? activeEffects(r, "freePass", team)[0] : undefined;
  if (task.kind === "bonus") return { score: pass ? 0 : roundScore(base), used: pass ? [pass.id] : [] };
  const doubles = activeEffects(r, "doubleNext", team);
  const risk = activeEffects(r, "doubleOrNothing", team)[0];
  const riskTaken = !!risk && r.risk === true;
  const multiplier = 2 ** Math.min(2, doubles.length + Number(riskTaken));
  const used = [...doubles.map((effect) => effect.id), ...(risk ? [risk.id] : []), ...(pass ? [pass.id] : [])];
  if (decision === "skipped") return { score: pass ? 0 : roundScore(base), used };
  const score = riskTaken && base <= 0
    ? -Math.min(Math.max(0, balance), roundScore(task.points * multiplier))
    : roundScore(base * multiplier);
  return { score, used };
}
