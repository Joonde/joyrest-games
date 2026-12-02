import { makeBefore, parseBefore } from "../../core/backStack";
import { buzzOrder, buzzRight, buzzWrong, EMPTY_BUZZ, isBuzz, syncBuzz } from "../../core/buzz";
import { startPodium } from "../../core/podium";
import { answerDeadline, answersMark, MAX_SCORE_DELTA, resultKey } from "../../core/session";
import type { Answer, Participant, Session, SessionChange } from "../../data/types";
import { activeEffects, cancelEffects, consumeEffects, keepRecentEffects, restoreJudgedEffects, riskOf, scoreWithEffects, spinThemeOf, themeOptions } from "./bonuses";
import { themeById, type RouletteContent, type RouletteTask } from "./content";
import { LOG_LIMIT, parseRouletteResult, PERMANENT_KEYS, queueWithLate, type LogEntry, type RouletteResult, type SpinRecord } from "./logic";
import { pickTask, seededRandom, spinOutcome, type Fallback } from "./spin";
import { activeTeams, automaticTask, battleVotes, ratingScore, roundScore, taskScores, validTaskAnswers } from "./tasks";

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
      "spin" in answer.value && answer.value.spin === true &&
      (!("themeId" in answer.value) || themeOptions(r).includes(spinThemeOf(answer.value) ?? "")))));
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

export function startSpin(session: Session, content: RouletteContent, seed: string, buttonLabel?: string, forcedTheme?: string): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  if (!canSpin(session, r) || !r.turn) return null;
  if (forcedTheme !== undefined && !themeOptions(r).includes(forcedTheme)) return null;
  const rolled = spinOutcome(content, {
    sectors: r.sectors, played: r.played, extra: r.turn.extra, lastRarity: r.lastRarity[r.turn.team] ?? null, forcedTheme,
  }, seed);
  if (!rolled) return null;
  const { themeId, taskId, rarity, angle, durationMs, curve, played, fallbacks } = rolled;
  const spin: SpinRecord = {
    id: session.state.step + ":" + seed, themeId, taskId, rarity, angle, durationMs, curve, replaced: false,
    ...(buttonLabel ? { buttonLabel: buttonLabel.slice(0, 40) } : {}),
  };
  const choice = activeEffects(r, "chooseTheme")[0];
  const effects = choice ? consumeEffects(r.effects, [choice.id]) : r.effects;
  return {
    state: {
      stage: "reveal", revealed: false, startedAt: "server", timeLimit: null, answered: 0,
      result: { ...recordTask(r, spin, played, "spin", fallbacks), mode: "spinning", effects },
    },
    expect: turnExpect(session),
  };
}

export function openSpunTask(session: Session): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const { phase, stage, step } = session.state;
  if (phase !== "playing" || stage !== "reveal" || r.mode !== "spinning" || !r.spin) return null;
  const introUntil = session.state.startedAt === null ? undefined : session.state.startedAt + r.spin.durationMs + 2_000;
  return {
    state: { step: step + 1, stage: "ready", startedAt: null, timeLimit: null, answered: 0, revealed: false, result: { ...r, spin: { ...r.spin, introUntil }, mode: "task" } },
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
  if (!availableTurn(session, r) || session.state.stage !== "ready" || !r.turn || !r.spin || r.spin.replaced || r.pause || r.choosingOpponent || r.battleTally || session.state.startedAt !== null) return null;
  const theme = themeById(content, r.spin.themeId);
  if (!theme) return null;
  const picked = pickTask(content, theme, {
    played: r.played[theme.id] ?? [], extra: r.turn.extra, lastRarity: r.lastRarity[r.turn.team] ?? null,
    sameRarity: r.spin.rarity, current: r.spin.taskId,
  }, seededRandom(seed));
  if (!picked || picked.task.id === r.spin.taskId) return null;
  const spin = { ...r.spin, taskId: picked.task.id, rarity: picked.rarity, replaced: true };
  return { state: { result: { ...recordTask(r, spin, picked.played, "replace", picked.fallbacks), opponent: null, buzz: null } }, expect: turnExpect(session) };
}

export function startTurnTask(session: Session, content: RouletteContent): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  if (!task || !availableTurn(session, r) || session.state.stage !== "ready" || r.pause || r.battleTally) return null;
  if (needsRiskChoice(r, task)) return {
    state: { stage: "question", startedAt: "server", timeLimit: null, answered: 0,
      result: { ...r, choosingRisk: true } },
    expect: turnExpect(session),
  };
  if (task.kind === "battle" && !battlePair(session, r)) return null;
  return {
    state: { stage: "question", startedAt: "server", timeLimit: task.seconds || null, revealed: false,
      result: { ...r, buzz: task.kind === "buzz" ? EMPTY_BUZZ : null } },
    expect: turnExpect(session),
  };
}

export function needsRiskChoice(r: RouletteResult, task: RouletteTask): boolean {
  return task.kind !== "bonus" && r.risk == null && activeEffects(r, "doubleOrNothing").length > 0;
}

export function riskAnswer(session: Session, r: RouletteResult, answers: readonly Answer[]): boolean | null {
  for (const answer of answers) {
    if (answer.pid !== r.turn?.team || answer.step !== session.state.step || answer.submittedAt === null ||
      (session.state.startedAt !== null && answer.submittedAt < session.state.startedAt)) continue;
    const value = riskOf(answer.value);
    if (value !== null) return value;
  }
  return null;
}

export function resolveRisk(session: Session, answers: readonly Answer[], fallback = false): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  if (!availableTurn(session, r) || !r.choosingRisk || session.state.stage !== "question") return null;
  const risk = riskAnswer(session, r, answers);
  if (risk === null && !fallback) return null;
  return {
    state: { stage: "ready", startedAt: null, timeLimit: null, answered: 0,
      result: { ...r, choosingRisk: false, risk: risk ?? false } },
    expect: { ...turnExpect(session), answers: answersMark(session.state.step, answers) },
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
  const { phase, stage } = session.state;
  const team = r.turn?.team;
  if (phase !== "playing" || !team || r.mode === "themes" || r.mode === "judged") return null;
  const exists = session.leaderboard[team]?.kind === "team";
  const task = currentTask(content, r);
  if (decision === "removed") {
    if (exists) return null;
  } else if (!exists || r.mode !== "task" || r.choosingRisk || !task ||
    (stage !== "question" && !(stage === "ready" && decision === "skipped" && task.kind === "battle"))) return null;
  const penalty = decision === "skipped" && task && !task.adult && !task.alcohol && !task.sport && !task.alt ? content.refusePenalty : 0;
  const earned = decision === "accepted" && task?.kind !== "bonus" ? (task?.points ?? 0) : -penalty;
  const extra = decision === "accepted" && task?.kind === "bonus" && task.effect === "extraSpin" && r.turn?.extra === false;
  return settleTurn(session, r, task, decision, answers, earned ? { [team]: earned } : {}, extra);
}

function settleTurn(session: Session, r: RouletteResult, task: RouletteTask | undefined, decision: TaskDecision | undefined, answers: readonly Answer[],
  scores: Record<string, number>, extra = false, votes?: Record<string, number>): SessionChange {
  const team = r.turn!.team;
  const outcome = task && decision !== "removed"
    ? scoreWithEffects(r, task, team, scores[team] ?? 0, decision ?? "accepted", session.leaderboard[team]?.score ?? 0) : null;
  const adjusted = Object.fromEntries(Object.entries(scores).map(([id, points]) => [id, roundScore(points)]));
  if (outcome && (team in scores || outcome.score !== 0)) adjusted[team] = outcome.score;
  if (outcome?.score === 0 && (scores[team] ?? 0) < 0) delete adjusted[team];
  const verdict = decision ?? (Object.values(adjusted).some((points) => points > 0) ? "accepted" : "rejected");
  const usedEffects = outcome?.used ?? [];
  const effects = consumeEffects(cancelEffects(r.effects, session.leaderboard), usedEffects);
  if (decision === "accepted" && task?.kind === "bonus" && (task.effect !== "extraSpin" || extra)) {
    effects.push({ id: r.turn!.n, team, kind: task.effect, status: "active" });
  }
  return {
    state: {
      stage: "reveal", revealed: true,
      result: { ...r, mode: "judged", effects, choosingRisk: false,
        judged: { decision: verdict, earned: adjusted[team] ?? 0, extra, scores: adjusted, votes, usedEffects },
        lastRarity: task ? { ...r.lastRarity, [team]: task.rarity } : r.lastRarity,
        lastOpponents: r.opponent ? { ...r.lastOpponents, [team]: r.opponent } : r.lastOpponents },
    },
    addScore: adjusted,
    expect: { ...turnExpect(session), answers: answersMark(session.state.step, answers) },
  };
}

export function autoJudge(session: Session, content: RouletteContent, answers: readonly Answer[]): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  if (!task || !availableTurn(session, r) || !r.turn || r.choosingRisk || session.state.stage !== "question") return null;
  const order = activeTeams(r.order, session.leaderboard);
  const scores = automaticTask(task) ? taskScores(task, r, session.state, order, answers, false)
    : (task.kind === "dance" || task.kind === "karaoke") && task.rate === "captains"
      ? { [r.turn.team]: ratingScore(task, r, session.state, order, answers, false) } : null;
  return scores && settleTurn(session, r, task, undefined, answers, scores);
}

export function battlePair(session: Session, r: RouletteResult): [string, string] | null {
  const team = r.turn?.team;
  const opponent = r.opponent;
  return team && opponent && team !== opponent && activeTeams(r.order, session.leaderboard).includes(opponent) ? [team, opponent] : null;
}

export function setBattleOpponent(session: Session, content: RouletteContent, opponent: string | null, answers: readonly Answer[] = []): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  if (!task || task.kind !== "battle" || !availableTurn(session, r) || !r.turn || r.choosingRisk || r.pause || (r.battleTally && battlePair(session, r))) return null;
  const order = activeTeams(r.order, session.leaderboard);
  const own = r.turn.team;
  const picking = session.state.stage === "question" && r.choosingOpponent;
  const lostOpponent = session.state.stage === "question" && !r.choosingOpponent && !battlePair(session, r);
  if (session.state.stage !== "ready" && !picking && !lostOpponent) return null;
  if (opponent === null) {
    if (task.opponent !== "captain" || battlePair(session, r) || picking || order.length < 2) return null;
    return {
      state: { stage: "question", startedAt: "server", timeLimit: null, answered: 0, result: { ...r, choosingOpponent: true, opponent: null } },
      expect: turnExpect(session),
    };
  }
  if (opponent === own || !order.includes(opponent)) return null;
  return {
    state: { stage: "ready", startedAt: null, timeLimit: null, answered: 0, result: { ...r, choosingOpponent: false, opponent, battleTally: null } },
    expect: { ...turnExpect(session), ...(picking ? { answers: answersMark(session.state.step, answers) } : {}) },
  };
}

export function chooseRandomOpponent(session: Session, seed: string): string | null {
  const r = parseRouletteResult(session.state.result);
  if (!r.turn) return null;
  const team = r.turn.team;
  const candidates = activeTeams(r.order, session.leaderboard).filter((id) => id !== team);
  const fresh = candidates.filter((id) => id !== r.lastOpponents?.[team]);
  const pool = fresh.length ? fresh : candidates;
  return pool[Math.floor(seededRandom(seed)() * pool.length)] ?? null;
}

export function battleUsesVote(session: Session, task: RouletteTask, r: RouletteResult, participants: readonly Participant[]): boolean {
  const pair = battlePair(session, r);
  if (!pair || task.judge === "host") return false;
  const neutral = activeTeams(r.order, session.leaderboard).filter((id) => !pair.includes(id));
  return task.judge === "hall" ? participants.some((p) => p.kind === "player" && p.teamId && neutral.includes(p.teamId)) : neutral.length > 0;
}

export function closeBattle(session: Session, content: RouletteContent, answers: readonly Answer[], participants: readonly Participant[], pick?: "split" | string): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  const pair = battlePair(session, r);
  const stage = session.state.stage;
  if (task?.kind !== "battle" || !availableTurn(session, r) || !pair || r.choosingOpponent || r.choosingRisk ||
    (stage !== "question" && (stage !== "ready" || !r.battleTally))) return null;
  const [a, b] = pair;
  const voted = battleUsesVote(session, task, r, participants);
  if (r.battleTally || !voted) {
    if (!pick || (pick !== "split" && !pair.includes(pick))) return null;
    const scores = pick === "split" ? { [a]: Math.floor(task.points / 2), [b]: Math.floor(task.points / 2) } : { [pick]: task.points };
    return settleTurn(session, r, task, "accepted", answers, scores, false, r.battleTally ?? undefined);
  }
  if (pick) return null;
  const votes = battleVotes(task, r, session.state, activeTeams(r.order, session.leaderboard), answers, participants);
  if (votes[a] === votes[b]) return {
    state: { stage: "ready", result: { ...r, battleTally: votes } },
    expect: { ...turnExpect(session), answers: answersMark(session.state.step, answers) },
  };
  return settleTurn(session, r, task, "accepted", answers, { [(votes[a] ?? 0) > (votes[b] ?? 0) ? a : b]: task.points }, false, votes);
}

export function updateTaskBuzz(session: Session, content: RouletteContent, answers: readonly Answer[], verdict?: "right" | "wrong" | "close"): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  if (task?.kind !== "buzz" || !availableTurn(session, r) || r.choosingRisk || session.state.stage !== "question") return null;
  const valid = validTaskAnswers(task, r, session.state, activeTeams(r.order, session.leaderboard), answers);
  const base = r.buzz ?? EMPTY_BUZZ;
  const fresh = syncBuzz(base, buzzOrder(valid, session.state.step), valid, session.state.step);
  const buzz = fresh ?? base;
  if (verdict === "right" && buzz.current && buzz.current === base.current) {
    return settleTurn(session, { ...r, buzz: buzzRight(buzz) }, task, "accepted", answers, { [buzz.current]: task.points });
  }
  if (verdict === "close") return settleTurn(session, { ...r, buzz }, task, "rejected", answers, {});
  const next = verdict === "wrong" && buzz.current && buzz.current === base.current ? buzzWrong(buzz) : verdict ? null : fresh;
  return next ? {
    state: { answered: valid.length, result: { ...r, buzz: next } },
    expect: { ...turnExpect(session), ...(verdict ? { answers: answersMark(session.state.step, answers) } : {}) },
  } : null;
}

export function adjustTurnScore(session: Session, team: string, value: number): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  if (r.mode !== "judged" || !r.judged || r.judged.decision === "removed" || session.state.phase !== "playing" ||
    session.state.stage !== "reveal" || !activeTeams(r.order, session.leaderboard).includes(team) ||
    !Number.isInteger(value) || value < 0 || value > MAX_SCORE_DELTA) return null;
  const previous = r.judged.scores ?? (r.turn ? { [r.turn.team]: r.judged.earned } : {});
  const delta = value - (previous[team] ?? 0);
  return delta === 0 ? null : {
    state: { result: { ...r, judged: { ...r.judged, scores: { ...previous, [team]: value } } } },
    addScore: { [team]: delta }, expect: turnExpect(session),
  };
}

export function acceptOpenAnswer(session: Session, content: RouletteContent, answers: readonly Answer[]): SessionChange | null {
  const r = parseRouletteResult(session.state.result);
  const task = currentTask(content, r);
  const team = r.turn?.team;
  if (task?.kind !== "open" || !team || r.judged?.decision !== "rejected" || r.mode !== "judged" ||
    session.state.phase !== "playing" || session.state.stage !== "reveal") return null;
  const order = activeTeams(r.order, session.leaderboard);
  if (!validTaskAnswers(task, r, session.state, order, answers).some((a) => a.pid === team)) return null;
  const scores = r.judged.scores ?? { [team]: r.judged.earned };
  const previous = scores[team] ?? 0;
  const effects = restoreJudgedEffects(r);
  const outcome = scoreWithEffects({ ...r, effects }, task, team, task.points, "accepted",
    (session.leaderboard[team]?.score ?? 0) - previous);
  return {
    addScore: { [team]: outcome.score - previous },
    state: { result: { ...r, effects: consumeEffects(effects, outcome.used),
      judged: { ...r.judged, decision: "accepted", earned: outcome.score,
        scores: { ...scores, [team]: outcome.score }, usedEffects: outcome.used } } },
    expect: { ...turnExpect(session), answers: answersMark(session.state.step, answers) },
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
    const podium = startPodium({ ...session, state: { ...session.state,
      result: { ...r, effects: cancelEffects(r.effects, session.leaderboard, true) } } });
    return { ...podium, expect: turnExpect(session) };
  }
  const team = hasExtra ? turn.team : (remaining ?? order[0]);
  const extra = activeEffects(r, "extraSpin")[0];
  const effects = keepRecentEffects(cancelEffects(
    hasExtra && extra ? consumeEffects(r.effects, [extra.id]) : r.effects, session.leaderboard));
  const local = Object.fromEntries(Object.entries(r).filter(([key]) => !(PERMANENT_KEYS as readonly string[]).includes(key)));
  const clock = { startedAt: session.state.startedAt, timeLimit: session.state.timeLimit };
  const before = makeBefore("reveal", { ...local, clock }, session.state.answered);
  return {
    state: {
      step: step + 1, stage: "question", startedAt: "server", timeLimit: null, revealed: false, answered: 0,
      result: { ...r, order, effects, risk: null, choosingRisk: false, mode: "spin", turn: { n: turn.n + 1, round, team, extra: hasExtra }, spin: null, pause: null, pauses: [], judged: null, opponent: null, choosingOpponent: false, battleTally: null, buzz: null, before },
    },
    expect: turnExpect(session),
  };
}

export function backTurn(session: Session): { change: SessionChange; clearAnswers?: number } | null {
  const r = parseRouletteResult(session.state.result);
  const { phase, stage, step } = session.state;
  if (phase !== "playing") return null;
  if (stage === "reveal" && r.mode === "judged" && r.turn && r.judged && r.judged.decision !== "removed") {
    const scores = r.judged.scores ?? { [r.turn.team]: r.judged.earned };
    return {
      change: {
        state: { stage: "question", revealed: false, result: { ...r, mode: "task", effects: cancelEffects(restoreJudgedEffects(r), session.leaderboard), judged: null, battleTally: null, buzz: r.buzz ? { ...r.buzz, winner: null } : null } },
        addScore: Object.fromEntries(Object.entries(scores).map(([id, points]) => [id, -points])),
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
        result: { ...r, ...result, effects: cancelEffects(parseRouletteResult(result).effects, session.leaderboard) },
      },
      expect: turnExpect(session),
    },
    clearAnswers: step,
  };
}
