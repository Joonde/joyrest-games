import { describe, expect, it } from "vitest";
import { canHardwareBuzz } from "../../core/hardware";
import { applyChange, startState } from "../../core/session";
import type { Answer, Participant, Session, SessionChange } from "../../data/types";
import { parseRoulette, type TaskKind } from "./content";
import { parseRouletteResult } from "./logic";
import { acceptsTaskAnswer, battleVotes, ratingScore, taskAnswerSlot, taskScores } from "./tasks";
import { acceptOpenAnswer, adjustTurnScore, autoJudge, backTurn, chooseRandomOpponent, closeBattle, setBattleOpponent, updateTaskBuzz } from "./turn";

const order = ["a", "b", "c", "d"];
const taskId = "selected";
function context(kind: TaskKind, fields: Record<string, unknown> = {}, result: Record<string, unknown> = {}) {
  const content = parseRoulette({ themes: [{ id: "theme", tasks: [
    { id: taskId, title: "Тема", text: "Ответьте", kind, points: 100, seconds: 20, ...fields },
  ] }] });
  const session: Session = {
    id: "session", code: "111111", hostId: "host", gameId: "game", gameTitle: "Рулетка", mechanic: "roulette",
    gameSnapshot: null, themeId: "joyrest", playMode: "teams", screenMode: "laptop", createdAt: 0,
    leaderboard: Object.fromEntries(order.map((id) => [id, { name: id, kind: "team", score: 0 }])),
    state: {
      ...startState(), step: 2, stage: "question", startedAt: 1000, timeLimit: 20,
      result: { mode: "task", order, turn: { n: 1, round: 1, team: "a" },
        spin: { id: "spin", taskId, themeId: "theme", rarity: "common" }, ...result },
    },
  };
  return { content, session, task: content.themes[0]!.tasks[0]!, r: parseRouletteResult(session.state.result) };
}

const answer = (pid: string, value: unknown, submittedAt = 2000, step = 2): Answer =>
  ({ id: `${step}-${pid}`, pid, uid: pid, value, submittedAt, step });
const player = (id: string, teamId: string): Participant =>
  ({ id, name: id, kind: "player", teamId, captainUid: id, joinedAt: 0 });

function apply(session: Session, change: SessionChange | null | undefined): Session {
  if (!change) throw new Error("Переход должен быть доступен");
  return applyChange(session, change, 3000);
}

describe("рулетка: формы и очки", () => {
  it("различает один вариант и точный набор и отклоняет ответ чужой команды", () => {
    const { task, r, session } = context("choice", { options: ["А", "Б", "В"], correct: [0, 2], choiceMode: "all" });
    expect(taskAnswerSlot(task, r, order, "a", true)).toBe("team");
    expect(taskAnswerSlot(task, r, order, "a", false)).toBeNull();
    expect(taskAnswerSlot(task, r, order, "b", true)).toBeNull();
    expect(acceptsTaskAnswer(task, r, order, "a", false, { choices: [0, 0] })).toBe(false);
    expect(taskScores(task, r, session.state, order, [answer("b", { choices: [0, 2] }), answer("a", { choices: [2, 0] })])).toEqual({ a: 100 });
    expect(taskScores(task, r, session.state, order, [answer("a", { choices: [2] })])).toEqual({ a: 0 });
    const any = { ...task, choiceMode: "any" as const };
    expect(taskScores(any, r, session.state, order, [answer("a", 2)])).toEqual({ a: 100 });
  });

  it("нормализует текст квиза и даёт долю очков за порядок и картинки", () => {
    const open = context("open", { answers: ["Ёлка"] });
    expect(taskScores(open.task, open.r, open.session.state, order, [answer("a", "  ЕЛКА!  ")])).toEqual({ a: 100 });
    const sort = context("order", { options: ["А", "Б", "В"], partial: true });
    expect(taskScores(sort.task, sort.r, sort.session.state, order, [answer("a", { order: [0, 2, 1] })])).toEqual({ a: 33 });
    expect(taskScores(sort.task, sort.r, sort.session.state, order, [answer("a", { order: [0, 0, 1] })])).toEqual({});
    const pictures = context("pictures", { pictures: [{ answers: ["Лодка"] }, { answers: ["Сосна"] }] });
    expect(taskScores(pictures.task, pictures.r, pictures.session.state, order, [answer("a", ["лодка", ""])])).toEqual({ a: 50 });
  });

  it("даёт места 1, 1, 3 при равенстве расстояния и отдельную надбавку за точность", () => {
    const { task, r, session } = context("number", { numberAnswer: 10, scoring: "places" });
    expect(taskScores(task, r, session.state, order, [
      answer("a", { guess: 9 }), answer("b", { guess: 11 }), answer("c", { guess: 12 }), answer("d", { guess: 14 }),
    ])).toEqual({ a: 100, b: 100, c: 30, d: 0 });
    expect(taskScores(task, r, session.state, order, [answer("a", { guess: 10 })])).toEqual({ a: 150 });
    expect(taskScores(task, r, session.state, order, [answer("a", { guess: 10 }, 999)])).toEqual({});
  });

  it("вычитает паузы из времени всех капитанов, включая конец таймера", () => {
    const { task, r, session } = context("speed", { options: ["Да", "Нет"], correct: [0] }, { pauses: [{ from: 5000, to: 15000 }] });
    session.state.timeLimit = 30;
    expect(taskScores(task, r, session.state, order, [answer("a", 0, 3000), answer("b", 0, 21000), answer("c", 1, 2000), answer("d", 0, 31000)]))
      .toEqual({ a: 100, b: 78, d: 50 });
  });

  it("при ручном исправлении прибавляет разницу и возвращает начисление всех команд", () => {
    const { content, session } = context("number", { numberAnswer: 10, scoring: "places" });
    const list = [answer("a", { guess: 10 }), answer("b", { guess: 11 })];
    const change = autoJudge(session, content, list);
    expect(change?.expect?.answers?.count).toBe(2);
    const judged = apply(session, change);
    expect(judged.leaderboard.a?.score).toBe(150);
    expect(judged.leaderboard.b?.score).toBe(60);
    const edit = adjustTurnScore(judged, "b", 40);
    expect(edit?.addScore).toEqual({ b: -20 });
    const corrected = apply(judged, edit);
    expect(adjustTurnScore(corrected, "b", 40)).toBeNull();
    const restarted = apply(corrected, backTurn(corrected)?.change);
    expect(restarted.state.startedAt).toBe(1000);
    expect(restarted.leaderboard.a?.score).toBe(0);
    expect(restarted.leaderboard.b?.score).toBe(0);
  });

  it("ручной зачёт открытого ответа сразу исправляет результат и не повторяет начисление", () => {
    const { content, session } = context("open", { answers: ["Ёлка"] });
    const list = [answer("a", "Ёлочка")];
    const rejected = apply(session, autoJudge(session, content, list));
    expect(acceptOpenAnswer(rejected, content, [])).toBeNull();
    const accepted = apply(rejected, acceptOpenAnswer(rejected, content, list));
    expect(parseRouletteResult(accepted.state.result).judged?.decision).toBe("accepted");
    expect(accepted.leaderboard.a?.score).toBe(100);
    expect(acceptOpenAnswer(accepted, content, list)).toBeNull();
  });

  it("оценивает выступление средним баллом нейтральных капитанов", () => {
    for (const kind of ["dance", "karaoke"] as const) {
      const { task, r, session } = context(kind, { rate: "captains" });
      expect(ratingScore(task, r, session.state, order, [answer("a", { rate: 1 }), answer("b", { rate: 5 }), answer("c", { rate: 3 }), answer("d", { rate: 8 })])).toBe(80);
      expect(taskAnswerSlot(task, r, order, "b", false)).toBeNull();
    }
  });

  it("в гонке передаёт слово и начисляет победителю, сохраняя очередь на возврате", () => {
    const { content, session } = context("buzz");
    const list = [answer("a", { buzz: true }, 2500), answer("b", { buzz: true }, 2000)];
    const queue = apply(session, updateTaskBuzz(session, content, list));
    expect(parseRouletteResult(queue.state.result).buzz?.current).toBe("b");
    const next = apply(queue, updateTaskBuzz(queue, content, list, "wrong"));
    expect(parseRouletteResult(next.state.result).buzz?.current).toBe("a");
    const won = apply(next, updateTaskBuzz(next, content, list, "right"));
    expect(won.leaderboard.a?.score).toBe(100);
    const back = apply(won, backTurn(won)?.change);
    expect(parseRouletteResult(back.state.result).buzz?.winner).toBeNull();
    expect(canHardwareBuzz("roulette", { content }, next.state, "c")).toBe(true);
    expect(canHardwareBuzz("roulette", { content }, next.state, "outsider")).toBe(false);
  });

  it("показывает итоги голосов зала лишь после закрытия и делит очки при ничьей", () => {
    const { task, r, content, session } = context("battle", { judge: "hall", points: 51 }, { opponent: "b" });
    const players = [player("one", "c"), player("two", "d"), player("player-a", "a")];
    const votes = [answer("one", { vote: "a" }), answer("two", { vote: "b" }), answer("player-a", { vote: "a" })];
    expect(taskAnswerSlot(task, r, order, "a", true)).toBeNull();
    expect(taskAnswerSlot(task, r, order, "c", false)).toBe("personal");
    expect(battleVotes(task, r, session.state, order, votes, players)).toEqual({ a: 1, b: 1 });
    expect(r.battleTally).toBeNull();
    const tied = apply(session, closeBattle(session, content, votes, players));
    expect(tied.state.stage).toBe("ready");
    expect(parseRouletteResult(tied.state.result).battleTally).toEqual({ a: 1, b: 1 });
    const closed = apply(tied, closeBattle(tied, content, votes, players, "split"));
    expect(closed.leaderboard.a?.score).toBe(25);
    expect(closed.leaderboard.b?.score).toBe(25);
  });

  it("выбирает соперника через капитана и оставляет решение ведущему без нейтральных команд", () => {
    const { task, content, session } = context("battle", { opponent: "captain", judge: "captains" }, { lastOpponents: { a: "b" } });
    expect(chooseRandomOpponent(session, "seed")).not.toBe("b");
    session.state.stage = "ready";
    const picking = apply(session, setBattleOpponent(session, content, null));
    const r = parseRouletteResult(picking.state.result);
    expect(acceptsTaskAnswer(task, r, order, "a", false, { opponent: "b" })).toBe(true);
    expect(acceptsTaskAnswer(task, r, order, "c", false, { opponent: "b" })).toBe(false);
    const chose = apply(picking, setBattleOpponent(picking, content, "b", [answer("a", { opponent: "b" })]));
    chose.leaderboard = { a: chose.leaderboard.a!, b: chose.leaderboard.b! };
    chose.state.stage = "question";
    const hostPick = apply(chose, closeBattle(chose, content, [], [], "b"));
    expect(hostPick.leaderboard.b?.score).toBe(100);
  });
});
