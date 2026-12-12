import { describe, expect, it } from "vitest";
import { applyChange, meetsExpect, startState } from "../../core/session";
import type { Answer, Session } from "../../data/types";
import { previewParticipants } from "../preview";
import {
  begin,
  accepts,
  clipFor,
  clips,
  evaluate,
  finish,
  missing,
  moment,
  parse,
  pause,
  read,
  retryLost,
  timeline,
  total,
  type Mark,
} from "./logic";
import { Attempt, Sensor } from "./sensor";
const { participants } = previewParticipants("teams", 2);
const blank: Session = {
  id: "test",
  code: "111111",
  hostId: "host",
  gameId: null,
  gameTitle: "",
  mechanic: "freeze",
  gameSnapshot: null,
  themeId: "joyrest",
  playMode: "teams",
  screenMode: "laptop",
  state: startState(),
  leaderboard: {},
  createdAt: null,
};
const settings = parse({ rounds: 2 });
const playing = applyChange(blank, begin(blank, participants, settings), 500);
const r = read(playing.state.result)!;
const answer = (pid: string, marks: Mark[], step = 1): Answer => ({
  pid,
  id: pid,
  step,
  uid: pid,
  submittedAt: 27500,
  value: { profile: "sensor", marks },
});
const good = answer("team1", ["hit", "hit", "hit"]),
  bad = answer("team2", ["hit", "moved", "hit"]),
  lost = answer("team2", ["hit", "lost", "still"]);
describe("Замри! • ход игры", () => {
  it("старые игры оставляют Neon, выбор сохраняется при повторе и не влияет на зачёт", () => {
    expect(parse().hero).toBe("neon");
    expect(parse({ hero: "toString" }).hero).toBe("neon");
    for (const hero of ["iskra", "joy", "neon"]) {
      const config = parse({ hero });
      const s = applyChange(blank, begin(blank, participants, config), 500);
      expect(read(s.state.result)?.settings.hero).toBe(hero);
      const replay = applyChange(s, retryLost(s, [good, lost], 33000), 33000);
      expect(read(replay.state.result)?.settings.hero).toBe(hero);
      expect(finish(s, [good, bad]).addScore).toEqual({ team1: 150, team2: 100 });
    }
  });
  it("соблюдает лист Стоп и границы фаз", () => {
    expect(clips.map((c) => [c.duration, ...c.stops])).toEqual([
      [24, 5, 12, 19],
      [27, 4, 11, 16, 23],
      [30, 5, 10, 18, 26],
      [35, 6, 14, 20, 25, 31],
      [40, 5, 12, 17, 23, 29, 36],
    ]);
    expect([-1, 0, 4999, 5000, 5499, 5500, 6999, 7000, 24000].map((t) => moment(r, t).mode)).toEqual([
      "ready",
      "move",
      "move",
      "react",
      "react",
      "hold",
      "hold",
      "move",
      "done",
    ]);
    expect([5000, 5500, 6999, 7000, 7001].map((t) => moment(r, t).music)).toEqual([5000, 5000, 5000, 5000, 5001]);
    expect(total(r)).toBe(27000);
    expect(clipFor(parse({ first: 4 }), 2)).toEqual(clips[0]);
  });
  it("валидирует формат, состав, профиль, время и границы настроек", () => {
    expect(parse({ first: 99, price: NaN, rounds: -4 })).toMatchObject({ first: 4, price: 150, rounds: 1 });
    expect(r.seats).toEqual(["team1", "team2"]);
    expect(read({ ...r, slots: [1, 1] })).toBeNull();
    const ok = (v: unknown = good.value, t = 27500, pid = "team1") => accepts(playing.state, pid, v, t);
    expect(ok()).toBe(true);
    for (const v of [
      null,
      { profile: "sensor", marks: ["hit"] },
      { profile: "tap", marks: ["hit", "hit", "hit"] },
      { profile: "sensor", marks: ["hit", "hit", "wrong"] },
      { profile: "sensor", marks: ["hit", "hit", "hit"], score: 150 },
    ])
      expect(ok(v)).toBe(false);
    expect(ok(undefined, 25000)).toBe(false);
    expect(ok(undefined, 32001)).toBe(false);
    expect(ok(undefined, 27500, "phone1")).toBe(false);
  });
  it("два из трёх дают 100 из 150. Дубли отсекаются, отмена сохраняет чужие прибавки", () => {
    const delta = finish(playing, [good, bad]);
    expect(delta.addScore).toEqual({ team1: 150, team2: 100 });
    const done = applyChange(playing, delta, 28000);
    expect(meetsExpect(done.state, delta.expect)).toBe(false);
    expect(() => finish(done, [good, bad])).toThrow();
    const bonus = applyChange(done, { addScore: { team1: 10 } }, 28001),
      undo = pause(bonus);
    const restored = applyChange(bonus, undo, 28002);
    expect(restored.leaderboard.team1?.score).toBe(10);
    expect(restored.leaderboard.team2?.score).toBe(0);
    expect(meetsExpect(restored.state, undo.expect)).toBe(false);
    const next = applyChange(done, begin(done, participants, settings), 29000);
    expect(read(next.state.result)?.number).toBe(2);
  });
  it("технический повтор меняет только потерянное окно для всех", () => {
    expect(() => finish(playing, [good, lost])).toThrow();
    expect(missing(evaluate(r, 1, [good]))).toEqual([0, 1, 2]);
    expect(() => retryLost(playing, [good, lost], 1000)).toThrow();
    const retry = applyChange(playing, retryLost(playing, [good, lost], 33000), 33000);
    const resumed = read(retry.state.result)!;
    expect(resumed.slots).toEqual([1]);
    expect(timeline(resumed).stops).toEqual([4000]);
    expect(finish(retry, [good, lost, answer("team1", ["moved"], 2), answer("team2", ["hit"], 2)]).addScore).toEqual({
      team1: 100,
      team2: 100,
    });
    expect(() => finish(retry, [good, bad])).toThrow();
  });
  it("пауза и повтор не увеличивают номер трека", () => {
    const paused = applyChange(playing, pause(playing), 4000);
    const restarted = applyChange(paused, begin(paused, participants, settings), 5000);
    expect(read(restarted.state.result)?.number).toBe(1);
    expect(restarted.state.step).toBe(2);
  });
});
describe("Замри! • окно неподвижности", () => {
  function check(active: (ms: number) => boolean, gap?: (ms: number) => boolean) {
    const a = new Attempt([5000]);
    for (let t = 0; t < 7000; t += 20) if (!gap?.(t)) a.feed(t, active(t));
    return a.marks()[0];
  }
  it("игнорирует короткий шум и движение на реакции", () => {
    expect(check((t) => t < 5300 || t === 6050 || t === 6080)).toBe("hit");
    expect(check((t) => t < 5500)).toBe("hit");
    expect(check((t) => t < 5620)).toBe("moved");
  });
  it("требует движения и непрерывных измерений", () => {
    expect(check(() => false)).toBe("still");
    expect(
      check(
        (t) => t < 3000,
        (t) => t > 5900 && t < 6300,
      ),
    ).toBe("lost");
    expect(
      check(
        (t) => t < 2000,
        (t) => t >= 6600,
      ),
    ).toBe("lost");
    expect(
      check(
        (t) => t < 2000,
        (t) => t < 1000,
      ),
    ).toBe("lost");
  });
  it("различает нажатие в период реакции, на стопе и потерю фокуса", () => {
    const a = new Attempt([5000, 12000, 19000], true);
    for (const t of [100, 5400, 8700, 12500, 17000]) a.feed(t, true);
    a.interrupt(19600);
    expect(a.marks()).toEqual(["hit", "moved", "lost"]);
  });
  it("калибрует покой, распознаёт ускорение и вращение, не меняет порог под нагрузкой", () => {
    const sensor = new Sensor();
    const feed = (t: number, a = 0, w = 0) =>
      sensor.feed(
        {
          accelerationIncludingGravity: { x: 0, y: 9.81, z: 0 },
          acceleration: { x: a, y: 0, z: 0 },
          rotationRate: { alpha: w, beta: 0, gamma: 0 },
        } as DeviceMotionEvent,
        t,
      );
    for (let i = 0; i < 60; i++) feed(i * 20, (i % 2) * 0.18);
    expect(sensor.ready).toBe(true);
    const limit = sensor.limit;
    expect(feed(1200, 0.35)).toBe(false);
    expect(feed(1220, 0, 84)).toBe(true);
    expect(feed(1240, 3)).toBe(true);
    expect(sensor.limit).toBe(limit);
    expect(sensor.fresh(1600)).toBe(false);
  });
});

describe("Танцевальные серии", () => {
  it("программа с подсказками и общими часами не меняет старые игры", () => {
    for (let first = 0; first < 5; first++) {
      const c = parse({ first, dance: true, hero: "joy", rounds: 5 });
      for (let take = 0; take < 4; take++) {
        const s = clipFor({ ...c, take });
        expect(s.duration).toBeGreaterThan(30);
        expect(s.duration).toBeLessThan(40);
        expect(s.stops[0]).toBeGreaterThan(6);
        expect(s.stops.at(-1)! + 2).toBeLessThan(s.duration);
        for (const [i, t] of s.stops.entries()) if (i) expect(t - s.stops[i - 1]!).toBeGreaterThan(3);
      }
      const show = applyChange(blank, begin(blank, participants, c), 500);
      const a = read(show.state.result)!;
      const plan = timeline(a);
      expect(plan.clip.id).toBe("D0" + (first + 1));
      for (const t of plan.stops) {
        expect(moment(a, t).music).toBe(moment(a, t + 1999).music);
        expect(moment(a, t + 2000).mode).toBe("move");
      }
      const p = applyChange(show, pause(show), 10000);
      const again = applyChange(p, begin(p, participants, c), 20000);
      expect(timeline(read(again.state.result)!).stops).toEqual(plan.stops);
    }
    expect(clipFor(parse({ hero: "joy" })).id).toBe("F01");
    expect(clipFor(parse({ hero: "neon", dance: true })).id).toBe("F01");
  });
});
