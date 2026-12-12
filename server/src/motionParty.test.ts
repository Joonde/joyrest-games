import Fastify from "fastify";
import { describe, it, expect, afterAll } from "vitest";
import { registerMotionParty } from "./motionParty";
import { Steering } from "../../test-motion/duo/steering";
import type { Frame } from "../../test-motion/duo/types";
describe("игры Джой и Искры", () => {
  const app = Fastify();
  let now = 1e9;
  registerMotionParty(app, () => now);
  afterAll(() => app.close());
  const domain = "test.games.joy-rest.ru";
  const request = (action: string, data: Record<string, unknown>, host = domain) =>
    app.inject({
      method: "POST",
      url: "/api/duo",
      headers: { host, origin: "https://" + host, "content-type": "application/json" },
      payload: { action, ...data },
    });
  async function send(action: string, data: Record<string, unknown>) {
    const r = await request(action, data);
    expect(r.statusCode, r.body.slice(0, 160)).toBe(200);
    return r.json<Frame>();
  }
  const auth = (f: Frame) => ({ key: f.key, code: f.code, ticket: f.ticket });
  const config = { game: "mime", hero: "joy", mode: "group", topic: "Профессия", total: 3, price: 150 };
  it("ограничивает доступ стендом, не раскрывает ответ, проверяет роли, сроки и повторы", async () => {
    expect((await request("create", config, "games.joy-rest.ru")).statusCode).toBe(404);
    const h = await send("create", config),
      host = auth(h),
      screen = { code: h.code, key: h.screen };
    const g = await send("join", { code: h.code, name: "Аня" });
    expect((await request("start", auth(g))).statusCode).toBe(409);
    const run = await send("start", host);
    host.ticket = run.ticket;
    const guest = { ...auth(g), ticket: run.ticket };
    for (const id of [screen, guest]) {
      const f = await send("poll", id);
      expect(f.art).toMatch(/^[a-f0-9]{6}$/);
      expect(f).not.toHaveProperty("answer");
      expect(f).not.toHaveProperty("aliases");
      expect(f).not.toHaveProperty("screen");
    }
    const reply = { ...guest, text: run.aliases![0]!.toUpperCase() };
    expect((await request("reply", reply)).statusCode).toBe(409);
    now = run.from;
    await send("reply", reply);
    expect((await request("reply", reply)).statusCode).toBe(409);
    expect((await send("poll", screen)).entries[0]?.text).toBeUndefined();
    now = run.until;
    expect((await send("poll", host)).entries[0]?.ok).toBe(true);
    expect((await send("poll", guest)).answer).toBeUndefined();
    expect((await request("publish", guest)).statusCode).toBe(409);
    const result = await send("publish", host);
    expect(result.entries[0]!.points).toBe(150);
    expect((await request("publish", host)).statusCode).toBe(409);
    expect((await send("poll", screen)).answer).toBe(run.answer);
    const again = await send("repeat", host);
    expect(again.entries[0]!.points).toBe(0);
    expect((await request("reply", reply)).statusCode).toBe(409);
    const rep = await send("replace", { ...host, ticket: again.ticket });
    expect(rep.kind).toBe(again.kind);
    expect(rep.art).not.toBe(run.art);
    now = rep.until;
    expect((await request("reply", { ...reply, ticket: rep.ticket })).statusCode).toBe(409);
    await send("close", host);
    expect((await request("poll", guest)).statusCode).toBe(404);
  });
  it("в устном режиме решение ведущего засчитывается один раз", async () => {
    const h = await send("create", { ...config, mode: "oral" }),
      host = auth(h);
    await send("team", { ...host, name: "Лисы" });
    expect((await request("join", { code: h.code, name: "Аня" })).statusCode).toBe(409);
    const f = await send("start", host);
    host.ticket = f.ticket;
    now = f.from;
    await send("pass", host);
    await send("judge", { ...host, id: f.entries[0]!.id, ok: true });
    const out = await send("publish", host);
    expect(out.entries[0]!.points).toBe(150);
  });
  it("все 20 стен, 3 уровня, поза в момент контакта, потеря и повтор", async () => {
    let f = await send("create", { ...config, game: "wall", mode: "solo", total: 20, hero: "iskra" });
    const id = auth(f);
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) {
      id.ticket = f.ticket;
      expect(f.until - f.from).toBe(i < 8 ? 5000 : i < 15 ? 4000 : 3000);
      expect(new Set(f.options).size).toBe(3);
      expect(f.options).toContain(f.target);
      seen.add(f.target!);
      expect((await request("reply", { ...id, mark: f.target })).statusCode).toBe(409);
      now = f.until;
      if (!i) {
        const lost = await send("reply", { ...id, mark: -1 });
        expect(lost.entries[0]?.missed).toBe(true);
        f = await send("repeat", id);
        id.ticket = f.ticket;
        now = f.until;
      }
      const result = await send("reply", { ...id, mark: i === 6 ? -2 : f.target });
      expect(result.entries[0]!.ok).toBe(i !== 6);
      f = await send("next", id);
    }
    expect(f.phase).toBe("end");
    expect(f.entries[0]?.points).toBe(2850);
    expect(seen.size).toBe(20);
  });
  it("все десять сцен различаются, порядок ответов закрыт", async () => {
    let f = await send("create", { ...config, topic: "Все", mode: "solo", total: 10 });
    const id = auth(f);
    const scenes = new Set();
    for (let i = 0; i < 10; i++) {
      id.ticket = f.ticket;
      expect(f.answer).toBeUndefined();
      scenes.add(f.art);
      now = f.until;
      const result = await send("poll", id);
      expect(result.answer).toBeTruthy();
      f = await send("next", id);
    }
    expect(f.phase).toBe("end");
    expect(scenes.size).toBe(10);
  });
  it("наклон на двух системах координат и отсутствие свежего сигнала", () => {
    for (const sign of [1, -1]) {
      const s = new Steering();
      for (let i = 0; i < 35; i++) s.record(0, 9.81 * sign, i * 20);
      expect(s.state(690)).toBe("ready");
      for (let i = 35; i < 53; i++) s.record(5 * sign, 8 * sign, i * 20);
      expect(s.lane).toBe(0);
      for (let i = 53; i < 68; i++) s.record(-5 * sign, 8 * sign, i * 20);
      expect(s.lane).toBe(2);
      expect(s.state(2000)).toBe("lost");
    }
  });
});
