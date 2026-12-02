import { describe, expect, it } from "vitest";
import { canHardwareBuzz } from "../../core/hardware";
import { applyChange, meetsExpect, secondsLeft, startState } from "../../core/session";
import type { Answer, Participant, Session, SessionChange } from "../../data/types";
import { runPreview } from "../preview";
import { parseRoulette, type BonusEffect } from "./content";
import type { TeamEffect } from "./bonuses";
import { rouletteTakesAudio, taskAudioOf } from "./audio";
import { DEMO_ROULETTE } from "./demo";
import { parseRouletteResult } from "./logic";
import { roulettePreview } from "./preview";
import { acceptOpenAnswer, autoJudge, backTurn, currentTask, judgeTurn, nextTurn, openSpunTask, pauseTurnTask, replaceTurnTask, resolveRisk, resumeTurnTask, spinAnswer, startSpin, startTurnTask } from "./turn";

const content = parseRoulette({ rounds: 1, themes: [{
  id: "music", name: "Музыка",
  tasks: [
    { id: "music-1", title: "Тема 1", text: "Сыграйте", points: 50, seconds: 30 },
    { id: "music-2", title: "Тема 2", text: "Спойте", points: 50, seconds: 30 },
  ],
}] });

function readyForSpin(): Session {
  return {
    id: "s", code: "111111", hostId: "host", gameId: "g", gameTitle: "Рулетка", mechanic: "roulette",
    gameSnapshot: null, themeId: "joyrest", playMode: "teams", screenMode: "laptop", createdAt: 0,
    leaderboard: {
      a: { kind: "team", name: "Искры", score: 0 },
      b: { kind: "team", name: "Орбита", score: 0 },
    },
    state: {
      ...startState(), step: 1, stage: "question", startedAt: 1000,
      result: { mode: "spin", sectors: ["music"], order: ["a", "b"], turn: { n: 1, round: 1, team: "a" } },
    },
  };
}

function apply(session: Session, change: SessionChange | null | undefined, now: number): Session {
  if (!change) throw new Error("Переход должен быть доступен");
  return applyChange(session, change, now);
}

function showTask(session = readyForSpin()): Session {
  const now = (session.state.startedAt ?? 1000) + 1000;
  const spinning = apply(session, startSpin(session, content, "тестовое зерно"), now);
  return apply(spinning, openSpunTask(spinning), now + 6200);
}

function answer(pid: string, value: unknown, submittedAt: number, step = 1): Answer {
  return { id: "answer-" + pid, uid: "u-" + pid, pid, value, submittedAt, step };
}

describe("рулетка: вращение и ход команды", () => {
  it("выбирает одну запись текущей команды, в том числе с Flic, и сохраняет однозначный результат", () => {
    const ready = readyForSpin();
    const wrong = [answer("b", { spin: true }, 2000), answer("a", { spin: true }, 900),
      answer("a", { spin: true }, 2000, 0), answer("a", { text: "крутить" }, 2050)];
    expect(spinAnswer(ready, wrong)).toBeUndefined();
    const hardware = answer("a", { buzz: true }, 2100);
    expect(spinAnswer(ready, [...wrong, hardware])).toEqual(hardware);
    expect(canHardwareBuzz("roulette", null, ready.state, "a")).toBe(true);
    expect(canHardwareBuzz("roulette", null, ready.state, "b")).toBe(false);
    const change = startSpin(ready, content, "ответ-1", "Жёлтая");
    expect(change).toEqual(startSpin(ready, content, "ответ-1", "Жёлтая"));
    expect(change?.expect).toMatchObject({ stage: "question", step: 1 });
    const spinning = apply(ready, change, 2100);
    expect(startSpin(spinning, content, "ответ-2")).toBeNull();
    expect(spinAnswer(spinning, [hardware])).toBeUndefined();
    const outcome = parseRouletteResult(spinning.state.result);
    expect(outcome.played.music).toHaveLength(1);
    expect(outcome.spin?.buttonLabel).toBe("Жёлтая");
    expect(spinning.state).toMatchObject({ startedAt: 2100, step: 1, stage: "reveal" });
    expect(showTask().state).toMatchObject({ step: 2, stage: "ready", startedAt: null });
  });

  it("даёт одну замену перед стартом, сохраняя показанное задание в колоде", () => {
    const shown = showTask();
    const old = currentTask(content, parseRouletteResult(shown.state.result));
    const replacement = apply(shown, replaceTurnTask(shown, content, "замена-1"), 9000);
    const result = parseRouletteResult(replacement.state.result);
    expect(currentTask(content, result)?.id).not.toBe(old?.id);
    expect(result.played.music).toContain(old?.id);
    expect(result.spin?.replaced).toBe(true);
    expect(replaceTurnTask(replacement, content, "замена-2")).toBeNull();
  });

  it("закрывает приём на паузе, продолжает от остатка и отменяет итог без перезапуска времени", () => {
    const shown = showTask();
    const task = apply(shown, startTurnTask(shown, content), 10000);
    expect(secondsLeft(task.state, 18000)).toBe(22);
    const pause = pauseTurnTask(task, 18000);
    expect(meetsExpect({ ...task.state, timeLimit: 40 }, pause?.expect)).toBe(false);
    const paused = apply(task, pause, 18000);
    expect(paused.state.stage).toBe("ready");
    expect(startTurnTask(paused, content)).toBeNull();
    expect(replaceTurnTask(paused, content, "пауза")).toBeNull();
    const resumed = apply(paused, resumeTurnTask(paused, 45000), 45000);
    expect(resumed.state.startedAt).toBe(10000);
    expect(secondsLeft(resumed.state, 45000)).toBe(22);
    expect(pauseTurnTask(resumed, 67000)).toBeNull();
    const supplied = [answer("a", { answer: "Да" }, 45010, 2)];
    const judgment = judgeTurn(resumed, content, "accepted", supplied);
    expect(judgment?.expect?.answers).toMatchObject({ step: 2, count: 1 });
    const scored = apply(resumed, judgment, 46000);
    expect(scored.leaderboard.a?.score).toBe(50);
    expect(judgeTurn(scored, content, "accepted", supplied)).toBeNull();
    const back = backTurn(scored);
    expect(back?.clearAnswers).toBeUndefined();
    const reopened = apply(scored, back?.change, 47000);
    expect(reopened.state).toMatchObject({ stage: "question", timeLimit: 57, startedAt: 10000 });
    expect(reopened.leaderboard.a?.score).toBe(0);
  });

  it("ограничивает заставку временем после вращения, не запуская таймер задания", () => {
    const ready = readyForSpin();
    const spinning = apply(ready, startSpin(ready, content, "тест заставки"), 2_500);
    const duration = parseRouletteResult(spinning.state.result).spin!.durationMs;
    const shown = apply(spinning, openSpunTask(spinning), 2_500 + duration);
    expect(shown.state.startedAt).toBeNull();
    expect(parseRouletteResult(shown.state.result).spin?.introUntil).toBe(2_500 + duration + 2_000);
  });

  it("сохраняет приоритет медиа при вращении и ответе, а слайды возвращают фон", () => {
    const ready = readyForSpin();
    expect(rouletteTakesAudio(ready, content)).toBe(false);
    const spinning = apply(ready, startSpin(ready, content, "тест звука"), 2_500);
    expect(rouletteTakesAudio(spinning, content)).toBe(true);
    const shown = showTask();
    const speaking = apply(shown, startTurnTask(shown, content), 10_000);
    const r = parseRouletteResult(speaking.state.result);
    const task = currentTask(content, r)!;
    const multimedia = {
      ...task,
      video: { source: "file" as const, name: "video.webm", url: "" },
      clip: { ...task.clip, trackId: "question", chorusStart: 10 },
      answerMusic: { trackId: "answer", start: 0, length: 10, fadeIn: 0, fadeOut: 0 },
    };
    expect(taskAudioOf(speaking, multimedia, r)).toBe("video");
    expect(taskAudioOf(speaking, { ...multimedia, video: task.video }, r)).toBe("question");
    expect(taskAudioOf({ ...speaking, state: { ...speaking.state, peek: "total" } }, multimedia, r)).toBeNull();
    const judged = apply(speaking, judgeTurn(speaking, content, "accepted", []), 11_000);
    const judgedResult = parseRouletteResult(judged.state.result);
    expect(taskAudioOf(judged, multimedia, judgedResult)).toBe("answer");
    expect(taskAudioOf(judged, { ...multimedia, answerMusic: null }, judgedResult)).toBe("chorus");
  });

  it("снимает штраф только за обычное задание и возвращает очки при откате", () => {
    const shown = showTask();
    const play = apply(shown, startTurnTask(shown, content), 10_000);
    const withPenalty = { ...content, refusePenalty: 20 };
    const scored = apply(play, judgeTurn(play, withPenalty, "skipped", []), 11_000);
    expect(scored.leaderboard.a?.score).toBe(-20);
    const back = apply(scored, backTurn(scored)?.change, 12_000);
    expect(back.leaderboard.a?.score).toBe(0);
    for (const tag of [{ adult: true }, { alcohol: true }, { sport: true }, { alt: "Безопасная замена" }]) {
      const safe = { ...withPenalty, themes: withPenalty.themes.map((theme) => ({
        ...theme, tasks: theme.tasks.map((item) => ({ ...item, ...tag })),
      })) };
      expect(judgeTurn(play, safe, "skipped", [])?.addScore).toEqual({});
    }
  });

  it("возвращает прошлый итог и не удаляет показанное задание при переходе к следующей команде", () => {
    const shown = showTask();
    const play = apply(shown, startTurnTask(shown, content), 10000);
    const judged = apply(play, judgeTurn(play, content, "accepted", []), 12000);
    const next = apply(judged, nextTurn(judged, content, []), 13000);
    expect(parseRouletteResult(next.state.result).turn?.team).toBe("b");
    const back = backTurn(next);
    expect(back?.clearAnswers).toBe(3);
    const recovered = apply(next, back?.change, 13005);
    expect(recovered.state).toMatchObject({ step: 2, stage: "reveal", startedAt: 10000, timeLimit: 30 });
    const reopened = apply(recovered, backTurn(recovered)?.change, 15000);
    expect(secondsLeft(reopened.state, 15000)).toBe(25);
    expect(recovered.leaderboard.a?.score).toBe(50);
    expect(parseRouletteResult(recovered.state.result).played).toEqual(parseRouletteResult(judged.state.result).played);
  });

  it("добавляет опоздавшую команду в конец и заканчивает круг после её хода", () => {
    const shown = showTask();
    const task = apply(shown, startTurnTask(shown, content), 10000);
    const judged = apply(task, judgeTurn(task, content, "skipped", []), 11000);
    judged.leaderboard.c = { kind: "team", name: "Новые", score: 0 };
    const teams: Participant[] = [{ id: "c", kind: "team", captainUid: "u-c", name: "Новые", teamId: null, joinedAt: 10800 }];
    const b = apply(judged, nextTurn(judged, content, teams), 12000);
    expect(parseRouletteResult(b.state.result).order).toEqual(["a", "b", "c"]);
    const bTask = showTask(b);
    const bPlay = apply(bTask, startTurnTask(bTask, content), 21000);
    const bJudged = apply(bPlay, judgeTurn(bPlay, content, "rejected", []), 23000);
    const c = apply(bJudged, nextTurn(bJudged, content, teams), 24000);
    expect(parseRouletteResult(c.state.result).turn).toMatchObject({ team: "c", round: 1 });
    const cTask = showTask(c);
    const cPlay = apply(cTask, startTurnTask(cTask, content), 31000);
    const cJudged = apply(cPlay, judgeTurn(cPlay, content, "accepted", []), 32000);
    expect(nextTurn(cJudged, content, teams)?.state?.stage).toBe("podium");
  });

  it("репетиция шаблона проходит все круги и награждение", () => {
    const preview = runPreview({ mechanic: "roulette", content: DEMO_ROULETTE, playMode: "teams", themeId: "joyrest",
      driver: roulettePreview, teams: 3, limit: 240 });
    const judged = preview.scenes.filter(({ session }) => session.state.stage === "reveal" && parseRouletteResult(session.state.result).mode === "judged");
    expect(judged.length).toBeGreaterThanOrEqual(DEMO_ROULETTE.rounds * 3);
    expect(parseRouletteResult(judged.at(-1)?.session.state.result).turn?.round).toBe(DEMO_ROULETTE.rounds);
    expect(preview.scenes.some(({ session }) => session.state.stage === "podium")).toBe(true);
  });
});

function bonus(id: number, kind: BonusEffect, team = "a"): TeamEffect {
  return { id, kind, team, status: "active" };
}

function withEffects(session: Session, effects: TeamEffect[]): Session {
  const result = parseRouletteResult(session.state.result);
  const turn = result.turn!;
  return { ...session, state: { ...session.state, result: {
    ...result, turn: { ...turn, n: 9 }, effects,
  } } };
}

describe("рулетка: бонусы команды", () => {
  it("выдаёт один бонус после зачёта, а «Назад» убирает его до следующего итога", () => {
    const task = showTask();
    const game = { ...content, themes: content.themes.map((theme) => ({
      ...theme, tasks: theme.tasks.map((item) => ({ ...item, kind: "bonus" as const, effect: "extraSpin" as const })),
    })) };
    const run = apply(task, startTurnTask(task, game), 10_000);
    const judged = apply(run, judgeTurn(run, game, "accepted", []), 11_000);
    expect(parseRouletteResult(judged.state.result).effects).toEqual([bonus(1, "extraSpin")]);
    expect(judgeTurn(judged, game, "accepted", [])).toBeNull();
    const extra = apply(judged, nextTurn(judged, game, []), 11_200);
    expect(parseRouletteResult(extra.state.result)).toMatchObject({
      turn: { team: "a", round: 1, extra: true }, effects: [{ status: "consumed" }],
    });
    const firstBack = apply(extra, backTurn(extra)?.change, 11_300);
    expect(parseRouletteResult(firstBack.state.result).effects).toEqual([bonus(1, "extraSpin")]);
    const secondBack = apply(firstBack, backTurn(firstBack)?.change, 11_400);
    expect(parseRouletteResult(secondBack.state.result).effects).toEqual([]);
    const again = apply(secondBack, judgeTurn(secondBack, game, "accepted", []), 11_500);
    expect(parseRouletteResult(again.state.result).effects).toEqual([bonus(1, "extraSpin")]);
  });

  it("Пропуск расходуется за фактический штраф, возвращается назад и сохраняется для безопасного задания", () => {
    const shown = withEffects(showTask(), [bonus(2, "freePass")]);
    const play = apply(shown, startTurnTask(shown, content), 10_000);
    const withPenalty = { ...content, refusePenalty: 20 };
    const skipped = apply(play, judgeTurn(play, withPenalty, "skipped", []), 11_000);
    expect(skipped.leaderboard.a?.score).toBe(0);
    expect(parseRouletteResult(skipped.state.result).effects[0]?.status).toBe("consumed");
    const back = apply(skipped, backTurn(skipped)?.change, 11_200);
    expect(parseRouletteResult(back.state.result).effects[0]?.status).toBe("active");
    const safe = { ...withPenalty, themes: withPenalty.themes.map((theme) => ({
      ...theme, tasks: theme.tasks.map((item) => ({ ...item, alt: "Безопасная замена" })),
    })) };
    const safeSkip = apply(back, judgeTurn(back, safe, "skipped", []), 11_500);
    expect(parseRouletteResult(safeSkip.state.result).effects[0]?.status).toBe("active");
  });

  it("риск принимает выбор капитана и начисляет не больше ×4, а «Назад» возвращает фактическое списание", () => {
    const shown = withEffects(showTask(), [bonus(2, "doubleNext"), bonus(3, "doubleOrNothing")]);
    shown.leaderboard.a!.score = 130;
    const choosing = apply(shown, startTurnTask(shown, content), 10_000);
    expect(choosing.state).toMatchObject({ stage: "question", timeLimit: null, result: { choosingRisk: true } });
    expect(judgeTurn(choosing, content, "accepted", [])).toBeNull();
    expect(resolveRisk(choosing, [answer("b", { rouletteRisk: true }, 10_001, 2)])).toBeNull();
    expect(resolveRisk(choosing, [answer("a", { rouletteRisk: true }, 9999, 2)])).toBeNull();
    const choice = [answer("a", { rouletteRisk: true }, 10_001, 2)];
    const decided = apply(choosing, resolveRisk(choosing, choice), 10_100);
    const play = apply(decided, startTurnTask(decided, content), 10_200);
    const failed = apply(play, judgeTurn(play, content, "rejected", choice), 11_000);
    expect(failed.leaderboard.a?.score).toBe(0);
    expect(parseRouletteResult(failed.state.result).judged?.scores).toEqual({ a: -130 });
    expect(parseRouletteResult(failed.state.result).effects.map((effect) => effect.status)).toEqual(["consumed", "consumed"]);
    const recovered = apply(failed, backTurn(failed)?.change, 11_100);
    expect(recovered.leaderboard.a?.score).toBe(130);
    expect(recovered.state.startedAt).toBe(10_200);
    expect(parseRouletteResult(recovered.state.result).risk).toBe(true);
    const passed = apply(recovered, judgeTurn(recovered, content, "accepted", choice), 11_200);
    expect(passed.leaderboard.a?.score).toBe(330);
    const declined = apply(choosing, resolveRisk(choosing, [], true), 10_100);
    const ordinary = apply(declined, startTurnTask(declined, content), 10_200);
    expect(judgeTurn(ordinary, content, "accepted", [])?.addScore).toEqual({ a: 100 });
  });

  it("удваивает свои очки до округления, оставляет бонусы других команд до их хода", () => {
    const shown = withEffects(showTask(), [bonus(2, "doubleNext"), bonus(3, "doubleNext", "b")]);
    const game = { ...content, themes: content.themes.map((theme) => ({
      ...theme, tasks: theme.tasks.map((item) => ({ ...item, kind: "number" as const, points: 15, numberAnswer: 2, scoring: "places" as const })),
    })) };
    const run = apply(shown, startTurnTask(shown, game), 10_000);
    const guesses = [answer("a", { guess: 2 }, 10_100, 2), answer("b", { guess: 3 }, 10_100, 2)];
    const result = apply(run, autoJudge(run, game, guesses), 11_000);
    expect(parseRouletteResult(result.state.result).judged?.scores).toEqual({ a: 45, b: 9 });
    expect(parseRouletteResult(result.state.result).effects.map((effect) => effect.status)).toEqual(["consumed", "active"]);
  });

  it("при автоматическом итоге отмечает зачёт по очкам после множителей и округления", () => {
    const game = { ...content, themes: content.themes.map((theme) => ({
      ...theme, tasks: theme.tasks.map((item) => ({
        ...item, kind: "order" as const, points: 1, partial: true, options: ["а", "б", "в"],
      })),
    })) };
    const answers = [answer("a", { order: [0, 2, 1] }, 10_100, 2)];
    const shown = showTask();
    const ordinary = apply(shown, startTurnTask(shown, game), 10_000);
    const withBonus = withEffects(ordinary, [bonus(2, "doubleNext")]);
    for (const [run, expected] of [[ordinary, "rejected"], [withBonus, "accepted"]] as const) {
      const result = apply(run, autoJudge(run, game, answers), 11_000);
      expect(parseRouletteResult(result.state.result).judged?.decision).toBe(expected);
    }
  });

  it("пересчитывает риск при зачёте похожего открытого ответа и полностью отменяет новый итог", () => {
    const shown = withEffects(showTask(), [bonus(2, "doubleOrNothing")]);
    shown.leaderboard.a!.score = 30;
    const game = { ...content, themes: content.themes.map((theme) => ({
      ...theme, tasks: theme.tasks.map((item) => ({ ...item, kind: "open" as const, answers: ["океан"] })),
    })) };
    const choosing = apply(shown, startTurnTask(shown, game), 10_000);
    const chosen = apply(choosing, resolveRisk(choosing, [answer("a", { rouletteRisk: true }, 10_100, 2)]), 10_200);
    const run = apply(chosen, startTurnTask(chosen, game), 10_300);
    const answers = [answer("a", "море", 10_400, 2)];
    const judged = apply(run, autoJudge(run, game, answers), 11_000);
    expect(judged.leaderboard.a?.score).toBe(0);
    const corrected = apply(judged, acceptOpenAnswer(judged, game, answers), 11_100);
    expect(corrected.leaderboard.a?.score).toBe(130);
    const back = apply(corrected, backTurn(corrected)?.change, 11_300);
    expect(back.leaderboard.a?.score).toBe(30);
    expect(parseRouletteResult(back.state.result).effects[0]?.status).toBe("active");
  });

  it("допускает только сохранённую тему команды и списывает выбор при вращении", () => {
    const ready = withEffects(readyForSpin(), [bonus(2, "chooseTheme")]);
    ready.state.result = {
      ...parseRouletteResult(ready.state.result), sectors: ["music", "dance"],
      choices: { a: { themes: ["dance"], by: "captain", at: 5 }, b: { themes: ["music"], by: "captain", at: 5 } },
    };
    const game = { ...content, themes: [...content.themes, { ...content.themes[0]!, id: "dance" }] };
    expect(startSpin(ready, game, "запуск", undefined, "music")).toBeNull();
    expect(spinAnswer(ready, [answer("a", { spin: true, themeId: "music" }, 1100)])).toBeUndefined();
    const chosen = answer("a", { spin: true, themeId: "dance" }, 1100);
    expect(spinAnswer(ready, [chosen])).toEqual(chosen);
    const spun = apply(ready, startSpin(ready, game, "запуск", undefined, "dance"), 1200);
    expect(parseRouletteResult(spun.state.result)).toMatchObject({
      spin: { themeId: "dance" }, effects: [{ status: "consumed" }],
    });
  });

  it("отменяет неиспользованные бонусы удалённой команды и на награждении", () => {
    const shown = withEffects(showTask(), [bonus(2, "chooseTheme"), bonus(3, "freePass", "b")]);
    const run = apply(shown, startTurnTask(shown, content), 10_000);
    delete run.leaderboard.a;
    const removed = apply(run, judgeTurn(run, content, "removed", []), 11_000);
    expect(parseRouletteResult(removed.state.result).effects[0]?.status).toBe("cancelled");
    const podium = apply(removed, nextTurn(removed, content, []), 11_100);
    expect(podium.state.stage).toBe("podium");
    expect(parseRouletteResult(podium.state.result).effects.map((effect) => effect.status)).toEqual(["cancelled", "cancelled"]);
  });
});
