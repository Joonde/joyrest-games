import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { registerMotionLab } from "./motionLab";

describe("проверка камеры на test", () => {
  const app = Fastify();
  registerMotionLab(app, resolve(import.meta.dirname, "../../test-motion/web"));
  afterAll(() => app.close());
  const host = "test.games.joy-rest.ru";
  const send = (action: string, payload: Record<string, unknown>, origin = "https://" + host) =>
    app.inject({
      method: "POST",
      url: "/api/motion/" + action,
      headers: { host, origin, "content-type": "application/json" },
      payload,
    });
  it("страница работает только на адресе test и не запрашивает микрофон", async () => {
    const r = await app.inject({ url: "/motion/camera", headers: { host } });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("/motion/camera#join=");
    expect(r.headers["permissions-policy"]).toContain("microphone=()");
    expect((await app.inject({ url: "/motion/camera", headers: { host: "games.joy-rest.ru" } })).statusCode).toBe(404);
    expect((await send("new", { mode: 2 }, "https://example.com")).statusCode).toBe(403);
  });
  it("приглашение одноразовое, подключение подтверждает ноутбук, после закрытия ключи недействительны", async () => {
    const { token, key } = (await send("new", { mode: 2 })).json();
    const join = { mode: 2, pin: "234567", token, sdp: { type: "offer", sdp: "v=0" } };
    expect((await send("join", { ...join, mode: 0 })).statusCode).toBe(400);
    const { client } = (await send("join", join)).json();
    expect((await send("join", join)).statusCode).toBe(400);
    expect((await send("poll", { key })).json()).toEqual({ pin: join.pin, sdp: join.sdp });
    expect((await send("poll", { client })).json()).toEqual({});
    const sdp = { type: "answer", sdp: "v=0" };
    expect((await send("accept", { key: token, sdp })).statusCode).toBe(400);
    expect((await send("accept", { key, sdp })).statusCode).toBe(200);
    expect((await send("poll", { client })).json()).toEqual({ sdp });
    expect((await send("close", { key })).statusCode).toBe(200);
    expect((await send("poll", { client })).statusCode).toBe(400);
  });
});
