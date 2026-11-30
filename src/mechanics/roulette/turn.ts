import { makeBefore, parseBefore } from "../../core/backStack";
import { isBuzz } from "../../core/buzz";
import { startPodium } from "../../core/podium";
import { answerDeadline, answersMark, resultKey } from "../../core/session";
import type { Answer, Participant, Session, SessionChange } from "../../data/types";
import { themeById, type RouletteContent, type RouletteTask } from "./content";
import { LOG_LIMIT, parseRouletteResult, PERMANENT_KEYS, queueWithLate, type LogEntry, type RouletteResult, type SpinRecord } from "./logic";
import { pickTask, seededRandom, spinOutcome, type Fallback } from "./spin";

export type TaskDecision = "accepted" | "rejected" | "skipped" | "removed";

function turnExpect(session: Session): NonNullable<SessionChange["expect"]> {
  const { step, stage, result, timeLimit } = session.state;
  return { phase: "playing", step, stage, timeLimit, result: resultKey(result) };
}

function canSpin(session: Session, r: RouletteResult): boolean {
  return session.state.phase === "playing" && session.state.stage === "question" && r.mode === "spin" &&
    r.turn !== null && session.leaderboard[r.turn.team]?.kind === "team";
}

export function spinAnswer(session: Session, answers: readonly Answer[]): Answer | undefined {
  const r = parseRouletteResult(session.state.result);
  if (!canSpin(session, r)) return undefined;
  const { step, startedAt } = session.state;
  return answers.find((answer) => answer.step === step && answer.pid === r.turn?.team &&
    (startedAt === null || (answer.submittedAt !== null && answer.submittedAt >= startedAt)) &&
    (isBuzz(answer.value) || (typeof answer.value === "object" && answer.value !== null &&
      "spin" in answer.value && answer.value.spin === true)));
}

function recordTask(r: RouletteResult, spin: SpinRecord, played: string[], kind: "spin" | "replace", fallbacks: Fallback[]): RouletteResult {
  const turn = r.turn!;
  const entry: LogEntry = { turn: turn.n, team: turn.team, kind, themeId: spin.themeId, taskId: spin.taskId };
  return {
    ...r,
    spin,
    played: { ...r.played, [spin.themeId]: played },
    log: [...r.log, entry, ...fallbacks.map((fallback) => ({ ...entry, kind: fallback }))].slice(-LOG_LIMIT),
  };
}

export function startSpin(session: Session, content: RouletteContent, seed: string, buttonLabel?: string): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  if (!canSpin(session, r) || !r.turn) return null;
  const rolled = spinOutcome(content, {
    sectors: r.sectors, played: r.played, extra: r.turn.extra, lastRarity: r.lastRarity[r.turn.team] ?? null,
  }, seed);
  if (!rolled) return null;
  const { themeId, taskId, rarity, angle, durationMs, curve, played, fallbacks } = rolled;
  const spin: SpinRecord = {
    id: session.state.step + ":" + seed, themeId, taskId, rarity, angle, durationMs, curve, replaced: false,
    ...(buttonLabel ? { buttonLabel: buttonLabel.slice(0, 40) } : {}),
  };
  return {
    state: {
      stage: "reveal", revealed: false, startedAt: "server", timeLimit: null, answered: 0,
      result: { ...recordTask(r, spin, played, "spin", fallbacks), mode: "spinning" },
    },
    expect: turnExpect(session),
  };
}

export function openSpunTask(session: Session): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const { phase, stage, step } = session.state;
  if (phase !== "playing" || stage !== "reveal" || r.mode !== "spinning" || !r.spin) return null;
  return {
    state: { step: step + 1, stage: "ready", startedAt: null, timeLimit: null, answered: 0, revealed: false, result: { ...r, mode: "task" } },
    expect: turnExpect(session),
  };
}

export function currentTask(content: RouletteContent, r: RouletteResult): RouletteTask | undefined {
  return r.spin ? themeById(content, r.spin.themeId)?.tasks.find((task) => task.id === r.spin?.taskId) : undefined;
}

function availableTurn(session: Session, r: RouletteResult): boolean {
  return session.state.phase === "playing" && r.mode === "task" && r.turn !== null &&
    session.leaderboard[r.turn.team]?.kind === "team";
}

export function replaceTurnTask(session: Session, content: RouletteContent, seed: string): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  if (!availableTurn(session, r) || session.state.stage !== "ready" || !r.turn || !r.spin || r.spin.replaced || r.pause) return null;
  const theme = themeById(content, r.spin.themeId);
  if (!theme) return null;
  const picked = pickTask(content, theme, {
    played: r.played[theme.id] ?? [], extra: r.turn.extra, lastRarity: r.lastRarity[r.turn.team] ?? null,
    sameRarity: r.spin.rarity, current: r.spin.taskId,
  }, seededRandom(seed));
  if (!picked || picked.task.id === r.spin.taskId) return null;
  const spin = { ...r.spin, taskId: picked.task.id, rarity: picked.rarity, replaced: true };
  return { state: { result: { ...recordTask(r, spin, picked.played, "replace", picked.fallbacks) } }, expect: turnExpect(session) };
}

export function startTurnTask(session: Session, content: RouletteContent): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  if (!task || !availableTurn(session, r) || session.state.stage !== "ready" || r.pause) return null;
  return {
    state: { stage: "question", startedAt: "server", timeLimit: task.seconds || null, revealed: false },
    expect: turnExpect(session),
  };
}

export function pauseTurnTask(session: Session, now: number): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const deadline = answerDeadline(session.state);
  if (!availableTurn(session, r) || deadline === null || deadline <= now) return null;
  return {
    state: { stage: "ready", result: { ...r, pause: { at: now, leftMs: deadline - now } } },
    expect: turnExpect(session),
  };
}

export function resumeTurnTask(session: Session, now: number): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const { startedAt, stage } = session.state;
  if (!availableTurn(session, r) || stage !== "ready" || startedAt === null || !r.pause) return null;
  const resumedAt = Math.max(now, r.pause.at);
  return {
    state: {
      stage: "question", timeLimit: (resumedAt - startedAt + r.pause.leftMs) / 1000,
      result: { ...r, pause: null, pauses: [...(r.pauses ?? []), { from: r.pause.at, to: resumedAt }] },
    },
    expect: turnExpect(session),
  };
}

export function judgeTurn(session: Session, content: RouletteContent, decision: TaskDecision, answers: readonly Answer[]): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const { phase, stage, step } = session.state;
  const team = r.turn?.team;
  if (phase !== "playing" || !team || r.mode === "themes" || r.mode === "judged") return null;
  const exists = session.leaderboard[team]?.kind === "team";
  const task = currentTask(content, r);
  if (decision === "removed") {
    if (exists) return null;
  } else if (!exists || r.mode !== "task" || stage !== "question" || !task) return null;
  const earned = decision === "accepted" && task?.kind !== "bonus" ? (task?.points ?? 0) : 0;
  const extra = decision === "accepted" && task?.kind === "bonus" && task.effect === "extraSpin" && r.turn?.extra === false;
  return {
    state: {
      stage: "reveal", revealed: true, answered: 0,
      result: {
        ...r, mode: "judged", judged: { decision, earned, extra },
        lastRarity: task ? { ...r.lastRarity, [team]: task.rarity } : r.lastRarity,
      },
    },
    addScore: earned === 0 ? undefined : { [team]: earned },
    expect: { ...turnExpect(session), answers: answersMark(step, answers) },
  };
}

export function nextTurn(session: Session, content: RouletteContent, participants: readonly Participant[]): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const { phase, step, stage } = session.state;
  const turn = r.turn;
  if (phase !== "playing" || stage !== "reveal" || r.mode !== "judged" || !turn) return null;
  const order = queueWithLate(r.order, session, participants);
  const currentIndex = r.order.indexOf(turn.team);
  const passed = new Set(r.order.slice(0, currentIndex + 1));
  const hasExtra = r.judged?.extra === true && order.includes(turn.team);
  const remaining = order.find((id) => !passed.has(id));
  const round = hasExtra || remaining ? turn.round : turn.round + 1;
  if (order.length < 2 || round > content.rounds || !order[0]) {
    const podium = startPodium(session);
    return { ...podium, expect: turnExpect(session) };
  }
  const team = hasExtra ? turn.team : (remaining ?? order[0]);
  const local = Object.fromEntries(Object.entries(r).filter(([key]) => !(PERMANENT_KEYS as readonly string[]).includes(key)));
  const clock = { startedAt: session.state.startedAt, timeLimit: session.state.timeLimit };
  const before = makeBefore("reveal", { ...local, clock }, session.state.answered);
  return {
    state: {
      step: step + 1, stage: "question", startedAt: "server", timeLimit: null, revealed: false, answered: 0,
      result: { ...r, order, mode: "spin", turn: { n: turn.n + 1, round, team, extra: hasExtra }, spin: null, pause: null, pauses: [], judged: null, before },
    },
    expect: turnExpect(session),
  };
}

export function backTurn(session: Session): { change: SessionChange; clearAnswers?: number } | null {
  const r = parseRouletteResult(session.state.result);
  const { phase, stage, step } = session.state;
  if (phase !== "playing") return null;
  if (stage === "reveal" && r.mode === "judged" && r.turn && r.judged && r.judged.decision !== "removed") {
    const earned = r.judged.earned;
    return {
      change: {
        state: { stage: "question", revealed: false, result: { ...r, mode: "task", judged: null } },
        addScore: earned ? { [r.turn.team]: -earned } : undefined,
        expect: turnExpect(session),
      },
    };
  }
  const before = parseBefore(r.before);
  if (stage !== "question" || r.mode !== "spin" || !before) return null;
  const { clock: _clock, ...result } = before.result;
  return {
    change: {
      state: {
        step: step - 1, stage: before.stage, revealed: true, startedAt: null, timeLimit: null, answered: before.answered,
        result: { ...r, ...result },
      },
      expect: turnExpect(session),
    },
    clearAnswers: step,
  };
}
