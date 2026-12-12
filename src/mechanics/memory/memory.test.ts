import { describe, expect, it } from "vitest";
import { applyChange, meetsExpect, startState } from "../../core/session";
import type { Answer, Session } from "../../data/types";
import { previewParticipants } from "../preview";
import { accepts, begin, evaluate, finish, openAnswer, parse, pause, read, slotAt, type Reply, type Tilt } from "./logic";
import { TiltReader, type Vector } from "./tilt";
const { participants } = previewParticipants("teams", 2);
const blank: Session = {
  id: "s",
  code: "111111",
  hostId: "h",
  gameId: null,
  gameTitle: "",
  mechanic: "memory",
  gameSnapshot: null,
  themeId: "joyrest",
  playMode: "teams",
  screenMode: "laptop",
  state: startState(),
  leaderboard: {},
  createdAt: null,
};
const settings = parse();
const shown = applyChange(
  blank,
  begin(blank, participants, settings, () => 0),
  500,
);
const ready = applyChange(shown, openAnswer(shown), 10000);
const r = read(ready.state.result)!;
const reply: Reply = { moves: r.pattern, interrupted: false, profile: "tilt" };
const a: Answer = { pid: "team1", uid: "phone1", step: 1, id: "1", submittedAt: 19000, value: reply };
const b: Answer = {
  ...a,
  pid: "team2",
  uid: "phone2",
  id: "2",
  value: { ...reply, moves: [r.pattern[0], r.pattern[2], r.pattern[1]] },
};
describe("Запомни движение", () => {
  it("ограничивает настройки и отбрасывает испорченное состояние", () => {
    expect(parse({ rounds: 100, pace: -10, price: NaN })).toMatchObject({ rounds: 9, pace: 750, price: 100 });
    expect(read({ ...r, pattern: ["L", "x", "F"] })).toBeNull();
    expect(read(undefined)).toBeNull();
  });
  it("использует капитанов, разные задания и три длины", () => {
    expect(r.seats).toEqual(["team1", "team2"]);
    const done = applyChange(ready, finish(ready, [a, b]), 21000);
    const next = applyChange(done, begin(done, participants, settings), 22000);
    expect(read(next.state.result)?.pattern).toHaveLength(4);
    expect(read(next.state.result)?.pattern[0]).not.toBe(r.pattern[0]);
    const second = applyChange(next, openAnswer(next), 30000);
    const val = { ...reply, moves: read(next.state.result)!.pattern };
    const scored = applyChange(
      second,
      finish(
        second,
        [a, b].map((x) => ({ ...x, step: 2, value: val })),
      ),
      43000,
    );
    const last = applyChange(scored, begin(scored, participants, settings), 45000);
    expect(read(last.state.result)?.pattern).toHaveLength(5);
  });
  it("границы шагов и доставка только в конце цепочки", () => {
    expect([1199, 1200, 4199, 4200, 10200].map((t) => slotAt(r, t))).toEqual([-1, 0, 0, 1, 3]);
    expect(accepts(shown.state, a.pid, reply, 22000)).toBe(false);
    expect(accepts(ready.state, a.pid, reply, 11000)).toBe(false);
    expect(accepts(ready.state, a.pid, reply, 19000)).toBe(true);
    expect(accepts(ready.state, a.pid, reply, 25000)).toBe(false);
  });
  it("не принимает чужую роль, неверную длину и другой профиль", () => {
    expect(accepts(ready.state, "phone1", reply, 19000)).toBe(false);
    for (const value of [null, {}, { ...reply, moves: ["F"] }, { ...reply, profile: "tap" }, { ...reply, score: 400 }])
      expect(accepts(ready.state, a.pid, value, 19000)).toBe(false);
  });
  it("сверяет по местам, пропуск не сдвигает оставшиеся, один ответ на участника", () => {
    const second = { ...b, value: { ...reply, moves: [r.pattern[0], null, r.pattern[2]] } };
    expect(evaluate(r, 1, [a, b, second]).map((x) => x.delta)).toEqual([100, 33]);
    expect(evaluate(r, 1, [a, second]).map((x) => x.delta)).toEqual([100, 67]);
  });
  it("не начисляет при потере сигнала и не переносит ответы между попытками", () => {
    expect(() => finish(ready, [a])).toThrow();
    expect(() => finish(ready, [a, { ...b, value: { ...reply, interrupted: true } }])).toThrow();
    const paused = applyChange(ready, pause(ready), 14000);
    const retry = applyChange(paused, begin(paused, participants, settings), 15000);
    expect(retry.state.step).toBe(2);
    expect(read(retry.state.result)?.number).toBe(1);
    expect(evaluate(r, 2, [a, b]).every((x) => x.issue)).toBe(true);
  });
  it("один зачёт и одна отмена сохраняют стороннюю прибавку", () => {
    const diff = finish(ready, [a, b]);
    const done = applyChange(ready, diff, 22000);
    expect(meetsExpect(done.state, diff.expect)).toBe(false);
    expect(diff.expect?.answers?.count).toBe(2);
    expect(() => finish(done, [a, b])).toThrow();
    const bonus = applyChange(done, { addScore: { team1: 15 } }, 22500);
    const undo = pause(bonus),
      back = applyChange(bonus, undo, 23000);
    expect(back.leaderboard.team1?.score).toBe(15);
    expect(back.leaderboard.team2?.score).toBe(0);
    expect(meetsExpect(back.state, undo.expect)).toBe(false);
  });
});
function rig(sign = 1) {
  const meter = new TiltReader(),
    events: Tilt[] = [];
  let time = 0;
  const send = (v: Vector, n = 30) => {
    for (let i = 0; i < n; i++) {
      const m = meter.update(v.map((k) => k * sign) as Vector, (time += 20));
      if (m.gesture) events.push(m.gesture);
    }
  };
  const center = () => send([0, 9.81, 0], 39);
  return { meter, events, center, send, clock: () => time };
}
describe("датчик наклона", () => {
  for (const sign of [1, -1])
    it("четыре направления, знак оси " + sign, () => {
      const h = rig(sign);
      h.center();
      h.send([5, 8.5, 0]);
      h.center();
      h.send([0, 8.5, -5]);
      h.center();
      h.send([-5, 8.5, 0]);
      h.center();
      h.send([0, 8.5, 5]);
      expect(h.events).toEqual(["L", "T", "R", "F"]);
      expect(h.meter.fresh(h.clock() + 600)).toBe(false);
    });
  it("удержание, дрожание и диагональ не порождают повторов", () => {
    const h = rig();
    h.center();
    h.send([0.5, 9.6, 0.4]);
    h.send([5, 7, 5]);
    expect(h.events).toEqual([]);
    h.center();
    h.send([5, 8.5, 0], 150);
    h.send([-5, 8.5, 0]);
    expect(h.events).toEqual(["L"]);
    h.center();
    h.send([5, 8.5, 0]);
    expect(h.events).toEqual(["L", "L"]);
  });
  it("до вертикальной калибровки и короткого всплеска нет жеста", () => {
    const h = rig();
    h.send([0, 0, 9.8], 80);
    expect(h.meter.live).toBe(false);
    h.center();
    h.send([6, 8, 0], 4);
    h.center();
    expect(h.events).toHaveLength(0);
  });
});
