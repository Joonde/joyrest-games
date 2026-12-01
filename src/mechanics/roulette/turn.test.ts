import { describe, expect, it } from "vitest";
import { canHardwareBuzz } from "../../core/hardware";
import { applyChange, meetsExpect, secondsLeft, startState } from "../../core/session";
import type { Answer, Participant, Session, SessionChange } from "../../data/types";
import { runPreview } from "../preview";
import { parseRoulette } from "./content";
import { rouletteTakesAudio, taskAudioOf } from "./audio";
import { DEMO_ROULETTE } from "./demo";
import { parseRouletteResult } from "./logic";
import { roulettePreview } from "./preview";
import { backTurn, currentTask, judgeTurn, nextTurn, openSpunTask, pauseTurnTask, replaceTurnTask, resumeTurnTask, spinAnswer, startSpin, startTurnTask } from "./turn";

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
