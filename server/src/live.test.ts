import * as freeze from "../../src/mechanics/freeze/logic";
import * as memory from "../../src/mechanics/memory/logic";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answersMark } from "../../src/core/session";
import { setAdminPassword } from "./admin-password";
import { buildApp } from "./app";
import { applyChange, checkChange, Hub, normalizeState, OpenStreams, sseFrame } from "./live";
import { migrate } from "./migrate";

describe("изменение пульта", () => {
  it("лишние поля состояния отбрасываются, неверные — отказ", () => {
    expect(checkChange({ state: { stage: "question", startedAt: "server", hack: 1 }, leaderboard: { p1: { name: "Аня", kind: "player", score: 10 }, p2: null } })).toEqual({
      state: { stage: "question", startedAt: "server", peek: null },
      leaderboard: { p1: { name: "Аня", kind: "player", score: 10 }, p2: null },
    });
    expect(checkChange({ state: { phase: "deleted" } })).toBeNull();
    expect(checkChange({ state: { startedAt: 12345 } })).toBeNull();
    expect(checkChange({ leaderboard: { "../x": null } })).toBeNull();
  });

  it("поля записи без очков (patch): чужое «+10» не затирается, убранный не возвращается (К-Н-3)", () => {
    const checked = checkChange({ addScore: { a: 100 }, patch: { a: { last: 100, move: 1, race: 2 }, gone: { last: 50 } } });
    expect(checked?.patch).toEqual({ a: { last: 100, move: 1, race: 2 }, gone: { last: 50 } });
    expect(checkChange({ patch: { a: { score: 5 } } })).toBeNull();
    expect(checkChange({ patch: { a: { name: "Х" } } })).toBeNull();
    expect(checkChange({ patch: { a: { move: 1.5 } } })).toBeNull();
    expect(checkChange({ patch: { a: { race: -1 } } })).toBeNull();
    expect(checkChange({ patch: { "../x": { last: 1 } } })).toBeNull();
    // На сервере у Ани уже 10 очков с другого пульта: прибавка ложится сверху, «+100» и стрелка — как прислал пульт.
    const board = { a: { name: "Аня", kind: "player" as const, score: 10, last: 0 } };
    const next = applyChange({ ...normalizeState({}), phase: "playing" }, board, checked!, 1);
    expect(next.leaderboard.a).toEqual({ name: "Аня", kind: "player", score: 110, last: 100, move: 1, race: 2 });
    expect(next.leaderboard.gone).toBeUndefined();
  });

  it("звук по кнопке ведущего: только известные звуки и короткий id", () => {
    expect(checkChange({ state: { cue: { id: "abc123", sound: "gong" } } })?.state.cue).toEqual({ id: "abc123", sound: "gong" });
    expect(checkChange({ state: { cue: null } })?.state.cue).toBeNull();
    expect(checkChange({ state: { cue: { id: "abc", sound: "siren" } } })).toBeNull();
    expect(checkChange({ state: { cue: { id: "../x", sound: "gong" } } })).toBeNull();
    expect(normalizeState({ cue: { id: "a", sound: "stop" }, phase: "playing" }).cue).toEqual({ id: "a", sound: "stop" });
    expect(normalizeState({ cue: "gong" }).cue).toBeNull();
  });

  it("музыка и микшер: трек по id, громкость 0–100", () => {
    expect(checkChange({ state: { music: { trackId: "t1", playing: true, rev: "r1" } } })?.state.music).toEqual({ trackId: "t1", playing: true, rev: "r1" });
    expect(checkChange({ state: { music: null } })?.state.music).toBeNull();
    expect(checkChange({ state: { music: { trackId: "../x", playing: true, rev: "r" } } })).toBeNull();
    expect(checkChange({ state: { mix: { music: 250, effects: -5, muted: true } } })?.state.mix).toEqual({ music: 100, effects: 0, muted: true });
    expect(checkChange({ state: { mix: "loud" } })).toBeNull();
  });

  it("слайд: известный вид, текст обрезается, пункты без пустых", () => {
    const slide = checkChange({ state: { slide: { id: "s1", kind: "rules", title: "Правила\nигры", text: "x".repeat(500), lines: ["Один", " ", "Два"], endsAt: null } } })?.state.slide;
    expect(slide).toMatchObject({ id: "s1", kind: "rules", title: "Правила игры", lines: ["Один", "Два"], endsAt: null });
    expect(slide?.text.length).toBe(400);
    expect(checkChange({ state: { slide: null } })?.state.slide).toBeNull();
    expect(checkChange({ state: { slide: { id: "s1", kind: "video", title: "" } } })).toBeNull();
  });

  it("время старта шага ставит сервер, null убирает запись таблицы", () => {
    const state = normalizeState({ phase: "playing", step: 2, stage: "ready" });
    const change = checkChange({ state: { stage: "question", startedAt: "server", timeLimit: 20 }, leaderboard: { gone: null, p1: { name: "Аня", kind: "player", score: 5 } } });
    expect(change).not.toBeNull();
    const next = applyChange(state, { gone: { name: "Боря", kind: "player", score: 1 } }, change!, 1_000_000);
    expect(next.state).toMatchObject({ phase: "playing", step: 2, stage: "question", startedAt: 1_000_000, timeLimit: 20 });
    expect(next.leaderboard).toEqual({ p1: { name: "Аня", kind: "player", score: 5 } });
  });

  it("событие для потока сериализуется один раз", () => {
    const event = { type: "patch", version: 2 };
    expect(sseFrame(event)).toBe('data: {"type":"patch","version":2}\n\n');
    expect(sseFrame(event)).toBe(sseFrame(event));
  });

  it("рассылка только подписчикам своего канала, отписка работает", () => {
    const hub = new Hub();
    const got: object[] = [];
    const stop = hub.subscribe("session:a", (e) => got.push(e));
    hub.publish("session:b", { x: 1 });
    hub.publish("session:a", { x: 2 });
    stop();
    hub.publish("session:a", { x: 3 });
    expect(got).toEqual([{ x: 2 }]);
    expect(hub.count("session:a")).toBe(0);
  });

  it("повторная отписка не стирает чужую подписку того же канала", () => {
    const hub = new Hub();
    const got: string[] = [];
    const stopA = hub.subscribe("session:a", () => got.push("a"));
    stopA();
    // Канал опустел и удалён; новый подписчик заводит новый набор — повтор старой отписки его не трогает.
    hub.subscribe("session:a", () => got.push("b"));
    stopA();
    hub.publish("session:a", {});
    expect(got).toEqual(["b"]);
    expect(hub.count("session:a")).toBe(1);
    // И в том же наборе: двойная отписка одного не удаляет канал с другими.
    const stopC = hub.subscribe("session:c", () => got.push("c1"));
    hub.subscribe("session:c", () => got.push("c2"));
    stopC();
    stopC();
    hub.publish("session:c", {});
    expect(got.slice(-1)).toEqual(["c2"]);
  });

  it("остановка: поток сначала отписывается, потом закрывается; новый поток после начала остановки — не открывается (503)", () => {
    const streams = new OpenStreams<{ destroyed: boolean; writableEnded: boolean; end(): void }>();
    const order: string[] = [];
    const res = { destroyed: false, writableEnded: false, end: () => order.push("end") };
    streams.add(res, () => order.push("close"));
    expect(streams.admit()).toBe(true);
    streams.closeAll();
    expect(order).toEqual(["close", "end"]);
    expect(streams.size).toBe(0);
    expect(streams.admit()).toBe(false);
  });
});

// Нужна настоящая PostgreSQL: в CI — сервис, локально — TEST_DATABASE_URL. Своя схема.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("игра в реальном времени на PostgreSQL", () => {
  const SCHEMA = "live_test";
  const admin = postgres(url ?? "", { max: 1, onnotice: () => {} });
  const sql = postgres(url ?? "", { max: 4, onnotice: () => {}, connection: { search_path: SCHEMA } });
  const HOST = "games.test";
  let clock = 1_800_000_000_000;
  const app = buildApp({
    version: "t",
    publicDir: null,
    checkDatabase: async () => true,
    sql,
    mediaDir: mkdtempSync(join(tmpdir(), "joyrest-media-")),
    auth: { limits: { perAccount: 1000, perIp: 1000, deviceDelayMs: () => 0 } },
    live: { now: () => clock, keepAliveMs: 60_000 },
  });
  let host = "";
  let hostUid = "";

  function cookieOf(res: { headers: Record<string, unknown> }): string {
    const raw = res.headers["set-cookie"];
    return (Array.isArray(raw) ? String(raw[0]) : String(raw ?? "")).split(";")[0] ?? "";
  }

  const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, cookie: string, payload?: object) =>
    app.inject({
      method,
      url: path,
      headers: method === "GET" ? { host: HOST, cookie } : { host: HOST, "x-joyrest": "1", origin: `https://${HOST}`, cookie },
      payload,
    });

  async function device(): Promise<{ cookie: string; uid: string }> {
    const res = await call("POST", "/api/auth/device", "");
    expect(res.statusCode, res.body).toBe(200);
    return { cookie: cookieOf(res), uid: res.json().uid };
  }

  async function newSession(id: string, playMode: "solo" | "teams" = "solo", snapshot?: unknown): Promise<string> {
    const res = await call("POST", "/api/sessions", host, {
      id,
      gameId: null,
      gameTitle: "Квиз",
      playMode,
      screenMode: "laptop",
      themeId: "joyrest",
      mechanic: "quiz",
      gameSnapshot: snapshot ?? { title: "Квиз", content: { questions: [] } },
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().code;
  }

  beforeAll(async () => {
    await admin.unsafe(`drop schema if exists ${SCHEMA} cascade`);
    await admin.unsafe(`create schema ${SCHEMA}`);
    await migrate(sql, resolve(import.meta.dirname, "../migrations"));
    await setAdminPassword(sql, "owner@example.com", "пароль-владельца-12");
    const res = await call("POST", "/api/auth/login", "", { email: "owner@example.com", password: "пароль-владельца-12" });
    host = cookieOf(res);
    hostUid = res.json().user.uid;
  });

  afterAll(async () => {
    await app.close();
    await sql.end();
    await admin.unsafe(`drop schema if exists ${SCHEMA} cascade`);
    await admin.end();
  });

  it("Запомни движение: ранний и повторный ответ отклоняются, зачёт и отмена однократны", async () => {
    const guest = await device();
    const base = "/api/sessions/memory1";
    const content = memory.parse();
    const created = await call("POST", "/api/sessions", host, {
      id: "memory1", gameId: null, gameTitle: "Память", playMode: "solo", screenMode: "laptop",
      themeId: "joyrest", mechanic: "memory", gameSnapshot: { title: "Память", content },
    });
    expect(created.statusCode, created.body).toBe(200);
    await call("POST", base + "/participants/" + guest.uid + "/join", guest.cookie, { name: "Лена", teamId: null });
    await call("POST", base + "/phase", host, { phase: "playing" });
    const load = async () => (await call("GET", base, host)).json();
    const apply = (change: object) => call("POST", base + "/apply", host, change);
    const show = memory.begin(await load(), [{ id: guest.uid, captainUid: guest.uid, name: "Лена", kind: "player", teamId: null, joinedAt: clock }], content);
    expect((await apply(show)).statusCode).toBe(200);
    const shown = await load();
    const pattern = memory.read(shown.state.result)!.pattern;
    const answer = (profile = "tilt") => call("POST", base + "/answers", guest.cookie,
      { step: shown.state.step, pid: guest.uid, value: { profile, moves: pattern, interrupted: false } });
    expect((await answer()).json()).toEqual({ result: "rejected" });
    expect((await apply(memory.openAnswer(shown))).statusCode).toBe(200);
    expect((await answer()).json()).toEqual({ result: "rejected" });
    clock += 8500;
    expect((await answer("tap")).json()).toEqual({ result: "rejected" });
    expect((await answer()).json()).toEqual({ result: "sent" });
    expect((await answer()).json()).toEqual({ result: "rejected" });
    const answers = (await call("GET", base + "/answers/1", host)).json();
    const score = memory.finish(await load(), answers);
    expect((await apply(score)).statusCode).toBe(200);
    expect((await apply(score)).statusCode).toBe(409);
    expect((await load()).leaderboard[guest.uid].score).toBe(100);
    const undo = memory.pause(await load());
    expect((await apply(undo)).statusCode).toBe(200);
    expect((await apply(undo)).statusCode).toBe(409);
    expect((await load()).leaderboard[guest.uid].score).toBe(0);
  });

  it("Замри! проверяет время и профиль, повторяет пропущенный стоп, начисляет и снимает очки один раз", async () => {
    const guest = await device();
    const base = "/api/sessions/freeze1";
    const content = freeze.parse();
    const created = await call("POST", "/api/sessions", host, {
      id: "freeze1", gameId: null, gameTitle: "Замри!", playMode: "solo", screenMode: "laptop",
      themeId: "joyrest", mechanic: "freeze", gameSnapshot: { title: "Замри!", content },
    });
    expect(created.statusCode, created.body).toBe(200);
    await call("POST", base + "/participants/" + guest.uid + "/join", guest.cookie, { name: "Лена", teamId: null });
    await call("POST", base + "/phase", host, { phase: "playing" });
    const load = async () => (await call("GET", base, host)).json();
    const apply = (change: object) => call("POST", base + "/apply", host, change);
    const show = freeze.begin(await load(), [{ id: guest.uid, captainUid: guest.uid, name: "Лена", kind: "player", teamId: null, joinedAt: clock }], content);
    expect((await apply(show)).statusCode).toBe(200);
    const answer = (step = 1, marks = ["hit", "lost", "hit"], profile = "sensor") =>
      call("POST", base + "/answers", guest.cookie, { step, pid: guest.uid, value: { profile, marks } });
    expect((await answer()).json()).toEqual({ result: "rejected" });
    clock += 27000;
    expect((await answer(1, ["hit", "hit", "hit"], "tap")).json()).toEqual({ result: "rejected" });
    expect((await answer(1, ["hit", "hit", "bad"])).json()).toEqual({ result: "rejected" });
    expect((await answer()).json()).toEqual({ result: "sent" });
    expect((await answer()).json()).toEqual({ result: "rejected" });
    const first = (await call("GET", base + "/answers/1", host)).json();
    const retry = freeze.retryLost(await load(), first, clock);
    expect((await apply(retry)).statusCode).toBe(200);
    expect(freeze.read((await load()).state.result)?.slots).toEqual([1]);
    clock += 10000;
    expect((await answer(2)).json()).toEqual({ result: "rejected" });
    expect((await answer(2, ["moved"])).json()).toEqual({ result: "sent" });
    const answers = (await call("GET", base + "/answers/2", host)).json();
    const score = freeze.finish(await load(), answers);
    expect((await apply(score)).statusCode).toBe(200);
    expect((await apply(score)).statusCode).toBe(409);
    expect((await load()).leaderboard[guest.uid].score).toBe(100);
    const undo = freeze.pause(await load());
    expect((await apply(undo)).statusCode).toBe(200);
    expect((await apply(undo)).statusCode).toBe(409);
    expect((await load()).leaderboard[guest.uid].score).toBe(0);
  });

  it("гость входит по устройству: cookie __Host-jr_d на 180 дней, повторный вход — тот же гость", async () => {
    const res = await call("POST", "/api/auth/device", "");
    expect(String(res.headers["set-cookie"])).toMatch(/^__Host-jr_d=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=15552000; HttpOnly; Secure; SameSite=Lax$/);
    const { uid } = res.json();
    expect(res.json().anonymous).toBe(true);
    const again = await call("POST", "/api/auth/device", cookieOf(res));
    expect(again.json().uid).toBe(uid);
    expect(again.headers["set-cookie"]).toBeUndefined();
    // Вошедший ведущий остаётся собой.
    expect((await call("POST", "/api/auth/device", host)).json()).toMatchObject({ uid: hostUid, anonymous: false });
  });

  it("сессию создаёт только ведущий; повтор того же запроса — та же сессия; код из 6 цифр", async () => {
    const guest = await device();
    expect((await call("POST", "/api/sessions", guest.cookie, { id: "nope" })).statusCode).toBe(403);
    const code = await newSession("sess1");
    expect(code).toMatch(/^\d{6}$/);
    expect(await newSession("sess1")).toBe(code);
    const found = await call("GET", `/api/sessions/by-code/${code}`, guest.cookie);
    expect(found.json()).toMatchObject({ id: "sess1", hostId: hostUid, state: { phase: "lobby", step: 0 }, leaderboard: {} });
    expect((await call("GET", `/api/sessions/by-code/${code}`, "")).statusCode).toBe(401);
  });

  it("игра: старт шага по часам сервера, ответ принимается один раз и только вовремя", async () => {
    await newSession("sess2");
    const guest = await device();
    expect((await call("POST", `/api/sessions/sess2/participants/${guest.uid}/join`, guest.cookie, { name: "Аня", teamId: null })).statusCode).toBe(200);
    // Чужой id участника — нельзя.
    expect((await call("POST", "/api/sessions/sess2/participants/other/join", guest.cookie, { name: "X", teamId: null })).statusCode).toBe(403);

    const answer = (value: string) => call("POST", "/api/sessions/sess2/answers", guest.cookie, { step: 0, pid: guest.uid, value });
    expect((await answer("a")).json()).toEqual({ result: "rejected" });

    expect((await call("POST", "/api/sessions/sess2/phase", guest.cookie, { phase: "playing" })).statusCode).toBe(403);
    expect((await call("POST", "/api/sessions/sess2/phase", host, { phase: "playing" })).statusCode).toBe(200);
    const apply = await call("POST", "/api/sessions/sess2/apply", host, { state: { stage: "question", startedAt: "server", timeLimit: 20 } });
    expect(apply.statusCode, apply.body).toBe(200);
    const session = (await call("GET", "/api/sessions/sess2", guest.cookie)).json();
    expect(session.state).toMatchObject({ phase: "playing", step: 0, stage: "question", startedAt: clock, timeLimit: 20 });

    // «Игры сейчас»: лёгкий список без снимка игры; гостю — нет.
    const overview = (await call("GET", "/api/sessions/overview", host)).json() as Array<Record<string, unknown>>;
    expect(overview.find((o) => o.id === "sess2")).toMatchObject({ phase: "playing", players: 1, hostName: expect.any(String) });
    expect(JSON.stringify(overview)).not.toContain("gameSnapshot");
    expect((await call("GET", "/api/sessions/overview", guest.cookie)).statusCode).toBe(403);
    // Идущую игру из списка не убрать; гостю — нельзя.
    expect((await call("POST", "/api/sessions/sess2/hide", host)).statusCode).toBe(409);
    expect((await call("POST", "/api/sessions/sess2/hide", guest.cookie)).statusCode).toBe(403);

    expect((await answer("b")).json()).toEqual({ result: "sent" });
    expect((await answer("c")).json()).toEqual({ result: "rejected" });
    const list = (await call("GET", "/api/sessions/sess2/answers/0", host)).json();
    expect(list).toEqual([{ id: `0_${guest.uid}`, step: 0, pid: guest.uid, uid: guest.uid, value: "b", submittedAt: clock, source: "phone" }]);
    expect((await call("GET", "/api/sessions/sess2/answers/0", guest.cookie)).statusCode).toBe(403);

    // Своё видно, чужое — нет.
    expect((await call("GET", `/api/sessions/sess2/answers/0/${guest.uid}`, guest.cookie)).json().value).toBe("b");
    const stranger = await device();
    expect((await call("GET", `/api/sessions/sess2/answers/0/${guest.uid}`, stranger.cookie)).statusCode).toBe(404);

    // Опоздал больше чем на 3 секунды запаса — не принимается.
    await call("POST", `/api/sessions/sess2/participants/${stranger.uid}/join`, stranger.cookie, { name: "Боря", teamId: null });
    clock += 24_000;
    expect((await call("POST", "/api/sessions/sess2/answers", stranger.cookie, { step: 0, pid: stranger.uid, value: "x" })).json()).toEqual({ result: "rejected" });

    expect((await call("DELETE", "/api/sessions/sess2/answers/0", host)).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/sess2/answers/0", host)).json()).toEqual([]);

    // Шаг, где ответ можно менять (ночь «Мафии»): ведущий отмечает `result.changeable`, повтор перезаписывает.
    expect((await call("POST", "/api/sessions/sess2/apply", host, { state: { step: 1, stage: "question", startedAt: "server", timeLimit: null, result: { changeable: true } } })).statusCode).toBe(200);
    const night = (value: string) => call("POST", "/api/sessions/sess2/answers", guest.cookie, { step: 1, pid: guest.uid, value });
    expect((await night("x")).json()).toEqual({ result: "sent" });
    expect((await night("y")).json()).toEqual({ result: "sent" });
    expect((await call("GET", `/api/sessions/sess2/answers/1/${guest.uid}`, guest.cookie)).json().value).toBe("y");
    // Чужой телефон чужой ответ не перепишет.
    expect((await call("POST", "/api/sessions/sess2/answers", stranger.cookie, { step: 1, pid: guest.uid, value: "z" })).json()).toEqual({ result: "rejected" });

    // «Назад» и снова «Показать вопрос», а удаление ответов не дошло: старый ответ не мешает новому.
    const again = (value: string) => call("POST", "/api/sessions/sess2/answers", guest.cookie, { step: 2, pid: guest.uid, value });
    expect((await call("POST", "/api/sessions/sess2/apply", host, { state: { step: 2, stage: "question", startedAt: "server", timeLimit: 20, result: null } })).statusCode).toBe(200);
    expect((await again("old")).json()).toEqual({ result: "sent" });
    expect((await call("POST", "/api/sessions/sess2/apply", host, { state: { stage: "ready", startedAt: null } })).statusCode).toBe(200);
    clock += 5_000;
    expect((await call("POST", "/api/sessions/sess2/apply", host, { state: { stage: "question", startedAt: "server", timeLimit: 20 } })).statusCode).toBe(200);
    expect((await again("new")).json()).toEqual({ result: "sent" });
    expect((await again("again")).json()).toEqual({ result: "rejected" });
    expect((await call("GET", `/api/sessions/sess2/answers/2/${guest.uid}`, guest.cookie)).json()).toMatchObject({ value: "new", submittedAt: clock });
  });

  it("команды: создать можно только в режиме команд; ответ отправляет капитан, участник видит ответ команды", async () => {
    await newSession("solo1");
    const guest = await device();
    expect((await call("POST", "/api/sessions/solo1/teams", guest.cookie, { id: "t1", name: "Команда" })).statusCode).toBe(403);

    await newSession("teams1", "teams");
    const captain = await device();
    const member = await device();
    expect((await call("POST", "/api/sessions/teams1/teams", captain.cookie, { id: "teamA", name: "Звёзды" })).json()).toEqual({ id: "teamA" });
    await call("POST", `/api/sessions/teams1/participants/${captain.uid}/join`, captain.cookie, { name: "Капитан", teamId: "teamA" });
    await call("POST", `/api/sessions/teams1/participants/${member.uid}/join`, member.cookie, { name: "Участник", teamId: "teamA" });
    expect((await call("GET", "/api/sessions/teams1/teams", member.cookie)).json().map((t: { id: string }) => t.id)).toEqual(["teamA"]);

    await call("POST", "/api/sessions/teams1/phase", host, { phase: "playing" });
    await call("POST", "/api/sessions/teams1/apply", host, { state: { stage: "question", startedAt: "server", timeLimit: null } });
    expect((await call("POST", "/api/sessions/teams1/answers", member.cookie, { step: 0, pid: "teamA", value: 1 })).json()).toEqual({ result: "rejected" });
    expect((await call("POST", "/api/sessions/teams1/answers", captain.cookie, { step: 0, pid: "teamA", value: 1 })).json()).toEqual({ result: "sent" });
    expect((await call("GET", "/api/sessions/teams1/answers/0/teamA", member.cookie)).json().value).toBe(1);

    // Ведущий назначает другого капитана.
    expect((await call("POST", "/api/sessions/teams1/participants/teamA/captain", host, { uid: member.uid })).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/teams1/participants/teamA", member.cookie)).json().captainUid).toBe(member.uid);
  });

  it("Гонка: капитан получает только своё слово, участник и экран — ни одного, пульт — все", async () => {
    const task = (id: string, answer: string) => ({ id, kind: "task", text: "Покажи слово", solo: "", options: ["", "", "", ""], correct: -1, answer, points: 100, seconds: 0 });
    const created = await call("POST", "/api/sessions", host, {
      id: "survival-secret",
      gameTitle: "Гонка",
      playMode: "teams",
      screenMode: "laptop",
      themeId: "joyrest",
      mechanic: "survival",
      gameSnapshot: { title: "Гонка", content: { rounds: [task("now", "слон | жираф"), task("future", "тигр | лев")] } },
    });
    expect(created.statusCode, created.body).toBe(200);
    const code = created.json().code as string;
    const capA = await device();
    const capB = await device();
    const member = await device();
    const screen = await device();
    await call("POST", "/api/sessions/survival-secret/teams", capA.cookie, { id: "teamA", name: "A" });
    await call("POST", "/api/sessions/survival-secret/teams", capB.cookie, { id: "teamB", name: "B" });
    await call("POST", `/api/sessions/survival-secret/participants/${capA.uid}/join`, capA.cookie, { name: "Капитан A", teamId: "teamA" });
    await call("POST", `/api/sessions/survival-secret/participants/${capB.uid}/join`, capB.cookie, { name: "Капитан B", teamId: "teamB" });
    await call("POST", `/api/sessions/survival-secret/participants/${member.uid}/join`, member.cookie, { name: "Участник", teamId: "teamA" });
    await call("POST", "/api/sessions/survival-secret/phase", host, { phase: "playing" });
    expect((await call("POST", "/api/sessions/survival-secret/apply", host, {
      state: { stage: "question", startedAt: "server", result: { round: 0, phase: "play", order: ["teamA", "teamB"] } },
      // Как startSurvival: таблица знает капитанов команд, по ним сервер персонализирует снимок.
      leaderboard: {
        teamA: { name: "A", kind: "team", score: 0, captainUid: capA.uid },
        teamB: { name: "B", kind: "team", score: 0, captainUid: capB.uid },
      },
    })).statusCode).toBe(200);
    const answers = (body: { gameSnapshot: { content: { rounds: Array<{ answer: string; hasWords?: boolean }> } } }) => body.gameSnapshot.content.rounds.map((round) => round.answer);
    const hostView = (await call("GET", "/api/sessions/survival-secret", host)).json();
    const aView = (await call("GET", "/api/sessions/survival-secret", capA.cookie)).json();
    const bView = (await call("GET", "/api/sessions/survival-secret", capB.cookie)).json();
    const memberView = (await call("GET", "/api/sessions/survival-secret", member.cookie)).json();
    const screenView = (await call("GET", "/api/sessions/survival-secret", screen.cookie)).json();
    expect(answers(hostView)).toEqual(["слон | жираф", "тигр | лев"]);
    expect(answers(aView)).toEqual(["слон", ""]);
    expect(answers(bView)).toEqual(["жираф", ""]);
    expect(answers(memberView)).toEqual(["", ""]);
    expect(answers(screenView)).toEqual(["", ""]);
    expect(memberView.gameSnapshot.content.rounds[0].hasWords).toBe(true);
    expect(JSON.stringify(aView)).not.toContain("жираф");
    expect(JSON.stringify(aView)).not.toContain("тигр");
    expect(answers((await call("GET", `/api/sessions/by-code/${code}`, capA.cookie)).json())).toEqual(["слон", ""]);
  });

  it("фотоотчёт: ведущий снимает до 3 фото, переснимает и удаляет; гость не может ни снять, ни посмотреть", async () => {
    await newSession("ph1");
    const webp = (fill: number) => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4, 0), Buffer.from("WEBP"), Buffer.alloc(3000, fill)]);
    const put = (slot: number, cookie: string, body: Buffer) =>
      app.inject({ method: "PUT", url: `/api/sessions/ph1/photos/${slot}`, headers: { host: HOST, "x-joyrest": "1", origin: `https://${HOST}`, cookie, "content-type": "image/webp", "x-width": "1600", "x-height": "1200" }, payload: body });
    const guest = await device();
    expect((await put(1, guest.cookie, webp(1))).statusCode).toBe(401);
    expect((await put(4, host, webp(1))).statusCode).toBe(404);
    expect((await put(1, host, Buffer.from("<html>"))).statusCode).toBe(400);
    expect((await put(1, host, webp(1))).json()).toMatchObject({ sessionId: "ph1", slot: 1, gameTitle: "Квиз", width: 1600 });
    const first = (await call("GET", "/api/sessions/ph1/photos", host)).json() as Array<{ url: string }>;
    expect((await put(1, host, webp(2))).statusCode).toBe(200);
    expect((await put(2, host, webp(3))).statusCode).toBe(200);
    const list = (await call("GET", "/api/sessions/ph1/photos", host)).json() as Array<{ slot: number; url: string }>;
    expect(list.map((p) => p.slot)).toEqual([1, 2]);
    expect(list[0]?.url).not.toBe(first[0]?.url);
    const file = await call("GET", list[0]?.url ?? "", host);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toContain("image/webp");
    expect((await call("GET", list[0]?.url ?? "", guest.cookie)).statusCode).toBe(401);
    expect((await call("GET", "/api/sessions/ph1/photos", guest.cookie)).statusCode).toBe(401);
    expect((await call("DELETE", "/api/sessions/ph1/photos/2", host)).statusCode).toBe(200);
    expect(((await call("GET", "/api/photos", host)).json() as Array<{ sessionId: string }>).filter((p) => p.sessionId === "ph1")).toHaveLength(1);
  });

  it("конец игры: чаевые ведущего, отзыв гостя после завершения (один на телефон), владелец показывает на сайте", async () => {
    await newSession("fz1");
    expect((await call("POST", "/api/me/tips", host, { url: "javascript:alert(1)" })).statusCode).toBe(400);
    expect((await call("POST", "/api/me/tips", host, { url: "https://pay.example.ru/tips/anna" })).json().url).toBe("https://pay.example.ru/tips/anna");
    const guest = await device();
    const finale = (await call("GET", "/api/finale/fz1", guest.cookie)).json();
    expect(finale).toMatchObject({ gameTitle: "Квиз", tipsUrl: "https://pay.example.ru/tips/anna", myReview: null });
    expect((await call("GET", "/api/finale/fz1", "")).statusCode).toBe(401);
    const review = { sessionId: "fz1", rating: 5, text: "Было здорово!", name: "Аня", consent: true };
    // До конца игры отзыв не принимается; без согласия — тоже.
    expect((await call("POST", "/api/reviews", guest.cookie, review)).statusCode).toBe(409);
    expect((await call("POST", "/api/sessions/fz1/finish", host, { participantsCount: 1 })).statusCode).toBe(200);
    expect((await call("POST", "/api/reviews", guest.cookie, { ...review, consent: false })).statusCode).toBe(400);
    expect((await call("POST", "/api/reviews", guest.cookie, { ...review, rating: 9 })).statusCode).toBe(400);
    expect((await call("POST", "/api/reviews", guest.cookie, review)).statusCode).toBe(200);
    expect((await call("POST", "/api/reviews", guest.cookie, { ...review, rating: 4, text: "Исправила" })).statusCode).toBe(200);
    expect((await call("GET", "/api/finale/fz1", guest.cookie)).json().myReview).toEqual({ rating: 4, text: "Исправила", name: "Аня" });
    const list = (await call("GET", "/api/reviews", host)).json() as Array<{ id: string; sessionId: string; status: string }>;
    const mine = list.filter((r) => r.sessionId === "fz1");
    expect(mine).toHaveLength(1);
    expect((await call("GET", "/api/reviews", guest.cookie)).statusCode).toBe(401);
    expect((await call("POST", `/api/reviews/${mine[0]?.id}/status`, guest.cookie, { status: "published" })).statusCode).toBe(401);
    expect((await call("POST", `/api/reviews/${mine[0]?.id}/status`, host, { status: "published" })).json().status).toBe("published");
    // Удалить отзыв: только владелец, только сам отзыв; повтор — 404.
    expect((await call("DELETE", `/api/reviews/${mine[0]?.id}`, guest.cookie)).statusCode).toBe(401);
    expect((await call("DELETE", `/api/reviews/${mine[0]?.id}`, host)).statusCode).toBe(200);
    expect(((await call("GET", "/api/reviews", host)).json() as Array<{ sessionId: string }>).filter((r) => r.sessionId === "fz1")).toHaveLength(0);
    expect((await call("DELETE", `/api/reviews/${mine[0]?.id}`, host)).statusCode).toBe(404);
    expect((await call("GET", "/api/finale/fz1", guest.cookie)).json().myReview).toBeNull();
    await call("POST", "/api/me/tips", host, { url: "" });
    expect((await call("GET", "/api/finale/fz1", guest.cookie)).json().tipsUrl).toBe("");
  });

  it("отзыв с формы сайта попадает в «Отзывы» студии, даже если Telegram не ответил", async () => {
    // Отдельное приложение с включённым сайтом на той же базе (ревью 29 октября 2026: отзыв уходил только в Telegram).
    const SITE = "joy-rest.test";
    const siteApp = buildApp({
      version: "t",
      publicDir: null,
      checkDatabase: async () => true,
      sql,
      site: { dir: mkdtempSync(join(tmpdir(), "joyrest-site-")), enabled: true, stubDir: null, hosts: [SITE], indexing: false },
      lead: {
        telegram: { token: "t", chatId: "1" },
        send: async () => {
          throw new Error("telegram 502");
        },
      },
    });
    const text = `Отзыв с сайта ${Date.now()}`;
    const res = await siteApp.inject({
      method: "POST",
      url: "/api/lead",
      headers: { host: SITE, "content-type": "application/json" },
      payload: JSON.stringify({ type: "review", consent: true, website: "", name: "Анна", rating: 4, text }),
    });
    expect(res.statusCode, res.body).toBe(200);
    await siteApp.close();
    const list = (await call("GET", "/api/reviews", host)).json() as Array<{ text: string; name: string; rating: number; status: string; sessionId: string }>;
    expect(list.filter((r) => r.text === text)).toEqual([expect.objectContaining({ name: "Анна", rating: 4, status: "new", sessionId: "site" })]);
  });

  it("завершение: по коду сессию больше не найти, пульт находит свою; итоги по ссылке без входа", async () => {
    const code = await newSession("fin1");
    await call("POST", "/api/sessions/fin1/leaderboard", host, { entries: { p1: { name: "Аня", kind: "player", score: 30 }, p2: { name: "Боря", kind: "player", score: 50 } } });
    expect((await call("POST", "/api/sessions/fin1/finish", host, { participantsCount: 2 })).statusCode).toBe(200);
    const guest = await device();
    expect((await call("GET", `/api/sessions/by-code/${code}`, guest.cookie)).statusCode).toBe(404);
    expect((await call("GET", `/api/sessions/by-code/${code}?host=${hostUid}`, host)).json()).toMatchObject({ id: "fin1", state: { phase: "finished" } });
    expect((await call("GET", `/api/sessions/by-code/${code}?host=${hostUid}`, guest.cookie)).statusCode).toBe(403);

    const result = (await call("GET", "/api/results/fin1", "")).json();
    expect(result).toMatchObject({ id: "fin1", hostId: hostUid, participantsCount: 2, board: [{ name: "Боря", score: 50 }, { name: "Аня", score: 30 }] });
    expect((await call("GET", `/api/results?host=${hostUid}`, host)).json().map((r: { id: string }) => r.id)).toContain("fin1");
    expect((await call("GET", `/api/results?host=${hostUid}`, guest.cookie)).statusCode).toBe(403);
    expect((await call("GET", `/api/sessions?host=${hostUid}`, host)).json().length).toBeGreaterThan(0);
  });

  it("завершение без игроков: в историю не попадает, как и пишет пульт (Н-14); повтор завершения — тоже 200 (Н-8)", async () => {
    await newSession("fin0");
    await call("POST", "/api/sessions/fin0/phase", host, { phase: "playing" });
    expect((await call("POST", "/api/sessions/fin0/finish", host, { participantsCount: 0 })).statusCode).toBe(200);
    expect((await call("GET", "/api/results/fin0", "")).statusCode).toBe(404);
    expect((await call("GET", "/api/sessions/fin0", host)).json().state.phase).toBe("finished");
    // С игроками: итоги пишутся в той же транзакции, что и «завершена»; повторное завершение их не теряет.
    await newSession("fin2");
    await call("POST", "/api/sessions/fin2/phase", host, { phase: "playing" });
    await call("POST", "/api/sessions/fin2/leaderboard", host, { entries: { p1: { name: "Аня", kind: "player", score: 20 } } });
    expect((await call("POST", "/api/sessions/fin2/finish", host, { participantsCount: 1 })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/fin2/finish", host, { participantsCount: 1 })).statusCode).toBe(200);
    expect((await call("GET", "/api/results/fin2", "")).json()).toMatchObject({ board: [{ name: "Аня", score: 20 }] });
  });

  it("мероприятие из блоков: один код, блок → перерыв → следующий блок, общий счёт, ответы прошлого блока в архиве", async () => {
    const snap = (title: string, mechanic: string) => ({ title, mechanic, themeId: "joyrest", content: { questions: [] } });
    const program = { title: "Вечер", blocks: [{ title: "Квиз", mechanic: "quiz", snapshot: snap("Квиз", "quiz") }, { title: "Ставка на знания", mechanic: "board", snapshot: snap("Ставка на знания", "board") }] };
    // Больше 5 блоков или блок без снимка — отказ.
    const bad = await call("POST", "/api/sessions", host, { id: "prog-bad", gameTitle: "Вечер", mechanic: "evening", program: { blocks: [{ title: "x", mechanic: "quiz" }] } });
    expect(bad.statusCode).toBe(400);
    // «Бубликатор», «Олимп» и «Игры Матрёшки» блоком вечера не ставятся (решения владельца 13 и 14 ноября 2026).
    for (const mechanic of ["bublikator", "olymp", "matryoshka"]) {
      const no = await call("POST", "/api/sessions", host, { id: `prog-${mechanic}`, gameTitle: "Вечер", mechanic: "evening", program: { blocks: [program.blocks[0], { title: "x", mechanic, snapshot: snap("x", mechanic) }] } });
      expect(no.statusCode, mechanic).toBe(400);
    }
    const created = await call("POST", "/api/sessions", host, { id: "prog1", gameId: "g1", gameTitle: "Вечер", mechanic: "evening", gameSnapshot: snap("Вечер", "evening"), playMode: "solo", screenMode: "laptop", themeId: "joyrest", program });
    expect(created.statusCode, created.body).toBe(200);
    const code = created.json().code as string;
    const guest = await device();
    const first = (await call("GET", `/api/sessions/by-code/${code}`, guest.cookie)).json();
    // Сессия начинается с первой игры; браузер видит программу без снимков.
    expect(first).toMatchObject({ mechanic: "quiz", gameSnapshot: { mechanic: "quiz" }, program: { title: "Вечер", at: "block", index: 0, blocks: [{ mechanic: "quiz" }, { mechanic: "board" }] } });
    expect(JSON.stringify(first.program)).not.toContain("snapshot");

    await call("POST", `/api/sessions/prog1/participants/${guest.uid}/join`, guest.cookie, { name: "Аня", teamId: null });
    await call("POST", "/api/sessions/prog1/phase", host, { phase: "playing" });
    await call("POST", "/api/sessions/prog1/apply", host, { state: { stage: "question", startedAt: "server", timeLimit: 20 } });
    expect((await call("POST", "/api/sessions/prog1/answers", guest.cookie, { step: 0, pid: guest.uid, value: "a" })).json()).toEqual({ result: "sent" });
    await call("POST", "/api/sessions/prog1/leaderboard", host, { entries: { [guest.uid]: { name: "Аня", kind: "player", score: 0 } } });
    await call("POST", "/api/sessions/prog1/apply", host, { addScore: { [guest.uid]: 120 } });

    // Гость не переключает вечер; неверный номер блока — 409.
    expect((await call("POST", "/api/sessions/prog1/program", guest.cookie, { action: "break", from: 0 })).statusCode).toBe(403);
    expect((await call("POST", "/api/sessions/prog1/program", host, { action: "break", from: 1 })).statusCode).toBe(409);
    expect((await call("POST", "/api/sessions/prog1/program", host, { action: "break", from: 0 })).statusCode).toBe(200);
    const pause = (await call("GET", "/api/sessions/prog1", guest.cookie)).json();
    expect(pause).toMatchObject({ mechanic: "evening", state: { phase: "playing", step: 0, stage: "ready" }, program: { at: "break", totals: { [guest.uid]: 120 } } });
    expect(pause.leaderboard[guest.uid].score).toBe(120);
    // Ответ прошлого блока больше не на шаге 0.
    expect((await call("GET", "/api/sessions/prog1/answers/0", host)).json()).toEqual([]);
    // Повтор того же действия (второй пульт) — 409, вечер не сдвигается дважды.
    expect((await call("POST", "/api/sessions/prog1/program", host, { action: "break", from: 0 })).statusCode).toBe(409);

    expect((await call("POST", "/api/sessions/prog1/program", host, { action: "next", from: 0 })).statusCode).toBe(200);
    const second = (await call("GET", "/api/sessions/prog1", guest.cookie)).json();
    expect(second).toMatchObject({ mechanic: "board", gameSnapshot: { mechanic: "board" }, program: { at: "block", index: 1 } });
    expect(second.leaderboard[guest.uid].score).toBe(0);
    // Тот же код — та же сессия.
    expect((await call("GET", `/api/sessions/by-code/${code}`, guest.cookie)).json().id).toBe("prog1");

    await call("POST", "/api/sessions/prog1/apply", host, { addScore: { [guest.uid]: 30 } });
    // Последний блок — сразу итоги вечера; «Завершить» пишет в историю общий счёт.
    expect((await call("POST", "/api/sessions/prog1/program", host, { action: "break", from: 1 })).statusCode).toBe(200);
    const final = (await call("GET", "/api/sessions/prog1", guest.cookie)).json();
    expect(final).toMatchObject({ mechanic: "evening", program: { at: "final" } });
    expect(final.program.results.map((r: { title: string }) => r.title)).toEqual(["Квиз", "Ставка на знания"]);
    expect((await call("POST", "/api/sessions/prog1/finish", host, { participantsCount: 1 })).statusCode).toBe(200);
    expect((await call("GET", "/api/results/prog1", "")).json().board).toEqual([{ name: "Аня", score: 150 }]);
    // После завершения вечер не переключить.
    expect((await call("POST", "/api/sessions/prog1/program", host, { action: "next", from: 1 })).statusCode).toBe(409);
  });

  it("вечер из блоков, закрытый посреди блока из «Игр сейчас»: в истории — общий счёт вечера; картинки — от игры блока", async () => {
    const snap = (mechanic: string) => ({ title: mechanic, mechanic, themeId: "joyrest", content: {} });
    const program = { title: "Вечер 2", blocks: [{ title: "Квиз", mechanic: "quiz", gameId: "gq", snapshot: snap("quiz") }, { title: "Лото", mechanic: "lotto", gameId: "gl", snapshot: snap("lotto") }] };
    expect((await call("POST", "/api/sessions", host, { id: "prog2", gameId: "ge", gameTitle: "Вечер 2", mechanic: "evening", gameSnapshot: snap("evening"), playMode: "solo", screenMode: "laptop", themeId: "joyrest", program })).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/prog2", host)).json().gameId).toBe("gq");
    await call("POST", "/api/sessions/prog2/phase", host, { phase: "playing" });
    await call("POST", "/api/sessions/prog2/leaderboard", host, { entries: { m1: { name: "Аня", kind: "player", score: 0 } } });
    await call("POST", "/api/sessions/prog2/apply", host, { addScore: { m1: 70 } });
    await call("POST", "/api/sessions/prog2/program", host, { action: "break", from: 0 });
    // В перерыве — id самого вечера.
    expect((await call("GET", "/api/sessions/prog2", host)).json().gameId).toBe("ge");
    await call("POST", "/api/sessions/prog2/program", host, { action: "next", from: 0 });
    expect((await call("GET", "/api/sessions/prog2", host)).json().gameId).toBe("gl");
    await call("POST", "/api/sessions/prog2/apply", host, { addScore: { m1: 5 } });
    expect((await call("POST", "/api/sessions/prog2/finish", host, { participantsCount: 0 })).statusCode).toBe(200);
    expect((await call("GET", "/api/results/prog2", "")).json()).toMatchObject({ mechanic: "evening", board: [{ name: "Аня", score: 75 }] });
    // Экран и телефоны тоже видят итоги вечера: блок закрыт, в таблице — общий счёт.
    const closed = (await call("GET", "/api/sessions/prog2", host)).json();
    expect(closed).toMatchObject({ mechanic: "evening", state: { phase: "finished" }, program: { at: "final" } });
    expect(closed.leaderboard.m1.score).toBe(75);
  });

  it("время вечера: начало — первый гость, перерывы — слайд «Перерыв», в итогах — их длительность", async () => {
    await newSession("ev1");
    expect((await call("GET", "/api/sessions/ev1", host)).json().eventStartedAt).toBeNull();
    const guest = await device();
    expect((await call("POST", `/api/sessions/ev1/participants/${guest.uid}/join`, guest.cookie, { name: "Аня" })).statusCode).toBe(200);
    const started = (await call("GET", "/api/sessions/ev1", host)).json().eventStartedAt as number;
    expect(started).toBeGreaterThan(0);
    // Повторный вход того же гостя начало не сдвигает.
    await call("POST", `/api/sessions/ev1/participants/${guest.uid}/join`, guest.cookie, { name: "Аня" });
    expect((await call("GET", "/api/sessions/ev1", host)).json().eventStartedAt).toBe(started);

    const slide = { id: "b1", kind: "break", title: "Перерыв", text: "", lines: [], endsAt: clock + 10 * 60_000 };
    expect((await call("POST", "/api/sessions/ev1/apply", host, { state: { slide } })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/ev1/apply", host, { state: { slide: null } })).statusCode).toBe(200);
    const [row] = await sql<{ breaks: Array<{ id: string; start: number; end: number }> }[]>`select breaks from sessions where id = 'ev1'`;
    expect(row?.breaks).toHaveLength(1);
    // Убрали раньше конца отсчёта — конец перерыва не позже отсчёта и не раньше начала.
    expect(row?.breaks[0]?.end).toBeGreaterThanOrEqual(row?.breaks[0]?.start ?? Infinity);
    expect(row?.breaks[0]?.end).toBeLessThan(slide.endsAt);
    // Перерыв 15 минут (подменяем время, чтобы не ждать).
    const t = Date.now();
    await sql`update sessions set breaks = ${sql.json([{ id: "b1", start: t - 20 * 60_000, end: t - 5 * 60_000 }] as never)} where id = 'ev1'`;
    await call("POST", "/api/sessions/ev1/leaderboard", host, { entries: { [guest.uid]: { name: "Аня", kind: "player", score: 10 } } });
    expect((await call("POST", "/api/sessions/ev1/finish", host, { participantsCount: 1 })).statusCode).toBe(200);
    const result = (await call("GET", "/api/results/ev1", "")).json();
    expect(result.breaksCount).toBe(1);
    expect(result.breaksMs).toBe(15 * 60_000);
    expect(result.startedAt).toBe(started);
  });

  it("показать ответ: пока пульт считал очки, пришёл ещё ответ — отказ; со свежим списком проходит", async () => {
    await newSession("ansg1");
    const first = await device();
    const second = await device();
    await call("POST", `/api/sessions/ansg1/participants/${first.uid}/join`, first.cookie, { name: "Аня", teamId: null });
    await call("POST", `/api/sessions/ansg1/participants/${second.uid}/join`, second.cookie, { name: "Боря", teamId: null });
    expect((await call("POST", "/api/sessions/ansg1/phase", host, { phase: "playing" })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/ansg1/apply", host, { state: { stage: "question", startedAt: "server", timeLimit: 20 } })).statusCode).toBe(200);
    const answer = (guest: { cookie: string; uid: string }) => call("POST", "/api/sessions/ansg1/answers", guest.cookie, { step: 0, pid: guest.uid, value: "a" });
    const list = async () => (await call("GET", "/api/sessions/ansg1/answers/0", host)).json() as Array<{ step: number; submittedAt: number | null }>;
    expect((await answer(first)).json()).toEqual({ result: "sent" });
    // Пульт взял список (один ответ) и считает очки — в это время отвечает второй гость.
    const stale = answersMark(0, await list());
    expect(stale.count).toBe(1);
    expect((await answer(second)).json()).toEqual({ result: "sent" });
    const expect0 = { phase: "playing", step: 0, stage: "question" };
    const late = await call("POST", "/api/sessions/ansg1/apply", host, { state: { stage: "reveal", revealed: true }, expect: { ...expect0, answers: stale } });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toEqual({ error: "failed-precondition" });
    // Вопрос остался открытым: принятый ответ не потерян.
    expect((await call("GET", "/api/sessions/ansg1", host)).json().state).toMatchObject({ stage: "question", revealed: false });
    // Свежий список — оба ответа в подсчёте, вопрос закрывается.
    const fresh = answersMark(0, await list());
    expect(fresh.count).toBe(2);
    expect((await call("POST", "/api/sessions/ansg1/apply", host, { state: { stage: "reveal", revealed: true }, expect: { ...expect0, answers: fresh } })).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/ansg1", host)).json().state).toMatchObject({ stage: "reveal", revealed: true });
    // Неверная отметка — 400; без отметки запись работает как раньше.
    expect((await call("POST", "/api/sessions/ansg1/apply", host, { state: { stage: "board" }, expect: { answers: { step: 0, count: -1, last: null, sum: 0 } } })).statusCode).toBe(400);
    expect((await call("POST", "/api/sessions/ansg1/apply", host, { state: { stage: "board" }, expect: { answers: { step: 0, count: 2, last: null } } })).statusCode).toBe(400);
    expect((await call("POST", "/api/sessions/ansg1/apply", host, { state: { stage: "board" }, expect: { step: 0, stage: "reveal" } })).statusCode).toBe(200);
  });

  it("сверка ответов ловит и ответ, заменённый другим с более ранним временем (шаг с изменяемым ответом)", async () => {
    await newSession("ansg2");
    const first = await device();
    const second = await device();
    await call("POST", `/api/sessions/ansg2/participants/${first.uid}/join`, first.cookie, { name: "Аня", teamId: null });
    await call("POST", `/api/sessions/ansg2/participants/${second.uid}/join`, second.cookie, { name: "Боря", teamId: null });
    await call("POST", "/api/sessions/ansg2/phase", host, { phase: "playing" });
    const open = { state: { stage: "question", startedAt: "server", timeLimit: 60, result: { changeable: true } } };
    expect((await call("POST", "/api/sessions/ansg2/apply", host, open)).statusCode).toBe(200);
    const answer = (guest: { cookie: string; uid: string }, value: string) =>
      call("POST", "/api/sessions/ansg2/answers", guest.cookie, { step: 0, pid: guest.uid, value });
    const list = async () => (await call("GET", "/api/sessions/ansg2/answers/0", host)).json() as Array<{ step: number; submittedAt: number | null }>;
    const started = clock;
    clock = started + 1000;
    expect((await answer(first, "a")).json()).toEqual({ result: "sent" });
    clock = started + 5000;
    expect((await answer(second, "a")).json()).toEqual({ result: "sent" });
    const stale = answersMark(0, await list());
    // Первый гость меняет ответ; время его записи раньше последнего ответа — число и «последний» прежние.
    clock = started + 3000;
    expect((await answer(first, "b")).json()).toEqual({ result: "sent" });
    const fresh = answersMark(0, await list());
    expect([fresh.count, fresh.last]).toEqual([stale.count, stale.last]);
    expect(fresh.sum).not.toBe(stale.sum);
    clock = started + 6000;
    const close = { state: { stage: "reveal", revealed: true } };
    expect((await call("POST", "/api/sessions/ansg2/apply", host, { ...close, expect: { answers: stale } })).statusCode).toBe(409);
    expect((await call("POST", "/api/sessions/ansg2/apply", host, { ...close, expect: { answers: fresh } })).statusCode).toBe(200);
  });

  it("пульт: устаревшее изменение — 409; прибавка очков складывается; после финиша — только музыка и слайды", async () => {
    await newSession("exp1");
    expect((await call("POST", "/api/sessions/exp1/apply", host, { state: { phase: "playing", step: 0, stage: "ready" }, expect: { phase: "lobby" } })).statusCode).toBe(200);
    // Второй «Начать игру» с отставшего пульта не возвращает игру к началу.
    expect((await call("POST", "/api/sessions/exp1/apply", host, { state: { step: 0 }, expect: { phase: "lobby" } })).statusCode).toBe(409);
    await call("POST", "/api/sessions/exp1/leaderboard", host, { entries: { p1: { name: "Аня", kind: "player", score: 0 } } });
    for (let i = 0; i < 3; i++) expect((await call("POST", "/api/sessions/exp1/apply", host, { addScore: { p1: 10 } })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/exp1/apply", host, { rename: { p1: "Анна" } })).statusCode).toBe(200);
    // Запоздавшее «добавить участника» не обнуляет очки.
    await call("POST", "/api/sessions/exp1/leaderboard", host, { entries: { p1: { name: "Анна", kind: "player", score: 0 } } });
    expect((await call("GET", "/api/sessions/exp1", host)).json().leaderboard.p1).toMatchObject({ name: "Анна", score: 30 });
    // Смена капитана команды доходит до таблицы, очки команды остаются.
    await call("POST", "/api/sessions/exp1/leaderboard", host, { entries: { t1: { name: "Утки", kind: "team", score: 0, colorIndex: 0, captainUid: "u1" } } });
    await call("POST", "/api/sessions/exp1/apply", host, { addScore: { t1: 50 } });
    await call("POST", "/api/sessions/exp1/leaderboard", host, { entries: { t1: { name: "Утки", kind: "team", score: 0, colorIndex: 0, captainUid: "u2" } } });
    expect((await call("GET", "/api/sessions/exp1", host)).json().leaderboard.t1).toMatchObject({ captainUid: "u2", score: 50, colorIndex: 0 });
    expect((await call("POST", "/api/sessions/exp1/apply", host, { addScore: { p1: 1e9 } })).statusCode).toBe(400);
    await call("POST", "/api/sessions/exp1/finish", host, { participantsCount: 1 });
    expect((await call("POST", "/api/sessions/exp1/apply", host, { state: { step: 3 } })).statusCode).toBe(409);
    expect((await call("POST", "/api/sessions/exp1/apply", host, { state: { cue: { id: "c1", sound: "gong" } } })).statusCode).toBe(200);
  });

  it("конец перерыва с двух пультов: убирает только тот же слайд (`expect.slide`), чужой слайд остаётся", async () => {
    await newSession("tech1");
    const tech = { id: "tb1", kind: "tech", title: "Пауза", text: "", lines: [], endsAt: clock + 60_000 };
    expect((await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: tech } })).statusCode).toBe(200);
    // Второй пульт за это время показал QR для опоздавших.
    const join = { id: "jq1", kind: "join", title: "Вход", text: "", lines: [], endsAt: null };
    expect((await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: join } })).statusCode).toBe(200);
    // Первый пульт по таймеру убирает «свой» перерыв — отказ, QR на месте.
    const late = await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: null }, expect: { slide: "tb1" } });
    expect(late.statusCode).toBe(409);
    expect(late.json()).toEqual({ error: "failed-precondition" });
    expect((await call("GET", "/api/sessions/tech1", host)).json().state.slide).toMatchObject({ id: "jq1" });
    // Тот же слайд — убирается; «слайда нет» тоже проверяется.
    expect((await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: null }, expect: { slide: "jq1" } })).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/tech1", host)).json().state.slide ?? null).toBeNull();
    expect((await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: join }, expect: { slide: null } })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: tech }, expect: { slide: null } })).statusCode).toBe(409);
    // Непонятный id — 400.
    expect((await call("POST", "/api/sessions/tech1/apply", host, { state: { slide: null }, expect: { slide: "не id" } })).statusCode).toBe(400);
  });

  it("экран зала сообщает пульту о себе; видит только ведущий; молчит минуту — нет экрана", async () => {
    await newSession("scr1");
    const screen = await device();
    expect((await call("GET", "/api/sessions/scr1/screen", host)).json()).toEqual({ screen: null });
    expect((await call("POST", "/api/sessions/scr1/screen", screen.cookie, { soundReady: "yes" })).statusCode).toBe(400);
    expect((await call("POST", "/api/sessions/scr1/screen", "", { soundReady: true, muted: false, musicBlocked: false })).statusCode).toBe(401);
    expect((await call("POST", "/api/sessions/scr1/screen", screen.cookie, { soundReady: true, muted: false, musicBlocked: false })).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/scr1/screen", host)).json()).toEqual({ screen: { soundReady: true, muted: false, musicBlocked: false, seenAt: clock } });
    expect((await call("GET", "/api/sessions/scr1/screen", screen.cookie)).statusCode).toBe(403);
    clock += 61_000;
    expect((await call("GET", "/api/sessions/scr1/screen", host)).json()).toEqual({ screen: null });
  });

  it("«Пульт не открыт» на экране зала — только если пульт молчит дольше минуты и гости ждут таблицы (Н-5)", async () => {
    await newSession("pq1");
    const screen = await device();
    const report = { soundReady: true, muted: false, musicBlocked: false };
    // Пульт только что спросил экран — тишины нет.
    await call("GET", "/api/sessions/pq1/screen", host);
    expect((await call("POST", "/api/sessions/pq1/screen", screen.cookie, report)).json().pultQuiet).toBe(false);
    clock += 61_000;
    // Пульт молчит, но ждать некому — не пугаем зал.
    expect((await call("POST", "/api/sessions/pq1/screen", screen.cookie, report)).json().pultQuiet).toBe(false);
    const guest = await device();
    expect((await call("POST", `/api/sessions/pq1/participants/${guest.uid}/join`, guest.cookie, { name: "Аня" })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/pq1/screen", screen.cookie, report)).json().pultQuiet).toBe(true);
    // В студии у ведущего — тоже.
    const row = ((await call("GET", "/api/sessions/overview", host)).json() as Array<{ id: string; pultQuiet: boolean }>).find((r) => r.id === "pq1");
    expect(row?.pultQuiet).toBe(true);
    // Пульт открыли — предупреждения нет.
    await call("GET", "/api/sessions/pq1/screen", host);
    expect((await call("POST", "/api/sessions/pq1/screen", screen.cookie, report)).json().pultQuiet).toBe(false);
    // Гость в таблице — тоже нет, даже если пульт снова молчит.
    await call("POST", "/api/sessions/pq1/leaderboard", host, { entries: { [guest.uid]: { name: "Аня", kind: "player", score: 0 } } });
    clock += 61_000;
    expect((await call("POST", "/api/sessions/pq1/screen", screen.cookie, report)).json().pultQuiet).toBe(false);
  });

  it("помощь зала по QR: голос без участия в игре, один на устройство, только пока ведущий открыл голосование", async () => {
    await newSession("aud1");
    const a = await device();
    const b = await device();
    const vote = (who: { cookie: string }, step: number, v: number) => call("POST", "/api/sessions/aud1/audience", who.cookie, { step, vote: v });
    expect((await call("POST", "/api/sessions/aud1/phase", host, { phase: "playing" })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/aud1/apply", host, { state: { step: 3, stage: "question", startedAt: "server", timeLimit: 20, result: { mode: "question" } } })).statusCode).toBe(200);
    expect((await vote(a, 3, 1)).json()).toEqual({ result: "rejected" });
    expect((await call("POST", "/api/sessions/aud1/apply", host, { state: { result: { mode: "audience", audienceVote: true } } })).statusCode).toBe(200);
    expect((await vote(a, 3, 1)).json()).toEqual({ result: "ok" });
    expect((await vote(a, 3, 2)).json()).toEqual({ result: "ok" });
    expect((await vote(b, 3, 2)).json()).toEqual({ result: "ok" });
    expect((await vote(b, 2, 0)).json()).toEqual({ result: "rejected" });
    expect((await vote(b, 3, -1)).statusCode).toBe(400);
    expect((await call("POST", "/api/sessions/aud1/audience", "", { step: 3, vote: 1 })).statusCode).toBe(401);
    expect((await call("GET", "/api/sessions/aud1/audience", host)).json()).toEqual({ step: 3, counts: [0, 0, 2, 0] });
    expect((await call("GET", "/api/sessions/aud1/audience", a.cookie)).statusCode).toBe(403);
    clock += 24_000;
    expect((await vote(a, 3, 0)).json()).toEqual({ result: "rejected" });
  });

  it("вернуться за своего игрока: только за того, кто не на связи; прежний телефон теряет доступ", async () => {
    await newSession("rej1");
    const anna = await device();
    expect((await call("POST", `/api/sessions/rej1/participants/${anna.uid}/join`, anna.cookie, { name: "🦊 Аня", teamId: null })).statusCode).toBe(200);
    expect((await call("POST", `/api/sessions/rej1/participants/${anna.uid}/touch`, anna.cookie)).statusCode).toBe(200);
    const phone = await device();
    // Аня на связи — за неё войти нельзя, в списке её нет.
    expect((await call("GET", "/api/sessions/rej1/offline", phone.cookie)).json()).toEqual([]);
    expect((await call("POST", `/api/sessions/rej1/participants/${anna.uid}/claim`, phone.cookie)).statusCode).toBe(409);
    clock += 80_000;
    expect((await call("GET", "/api/sessions/rej1/offline", phone.cookie)).json()).toEqual([{ pid: anna.uid, name: "🦊 Аня", team: null }]);
    expect((await call("POST", `/api/sessions/rej1/participants/${anna.uid}/claim`, host)).statusCode).toBe(403);
    const claimed = await call("POST", `/api/sessions/rej1/participants/${anna.uid}/claim`, phone.cookie);
    expect(claimed.statusCode, claimed.body).toBe(200);
    const newCookie = cookieOf(claimed);
    expect((await call("POST", "/api/auth/device", newCookie)).json()).toMatchObject({ uid: anna.uid, anonymous: true });
    // Старый телефон Ани больше не она.
    expect((await call("POST", "/api/auth/device", anna.cookie)).json().uid).not.toBe(anna.uid);
    // Телефон, у которого уже есть свой игрок, за другого не входит.
    const boris = await device();
    await call("POST", `/api/sessions/rej1/participants/${boris.uid}/join`, boris.cookie, { name: "Боря", teamId: null });
    clock += 80_000;
    expect((await call("POST", `/api/sessions/rej1/participants/${anna.uid}/claim`, boris.cookie)).statusCode).toBe(409);
  });

  it("вернуться за игрока нельзя, если его телефон играет в другой идущей игре", async () => {
    await newSession("rej2");
    await newSession("rej3");
    const vera = await device();
    expect((await call("POST", `/api/sessions/rej2/participants/${vera.uid}/join`, vera.cookie, { name: "Вера", teamId: null })).statusCode).toBe(200);
    expect((await call("POST", `/api/sessions/rej3/participants/${vera.uid}/join`, vera.cookie, { name: "Вера", teamId: null })).statusCode).toBe(200);
    clock += 80_000;
    const thief = await device();
    expect((await call("POST", `/api/sessions/rej2/participants/${vera.uid}/claim`, thief.cookie)).statusCode).toBe(409);
    expect((await call("POST", "/api/auth/device", vera.cookie)).json().uid).toBe(vera.uid);
  });

  it("физические кнопки: host-only привязка, серверный buzz, повтор и замена устройства", async () => {
    await newSession("hw1", "solo", { title: "Квиз", content: { questions: [{ kind: "buzz" }] } });
    const guest = await device();
    expect((await call("POST", `/api/sessions/hw1/participants/${guest.uid}/join`, guest.cookie, { name: "Аня", teamId: null })).statusCode).toBe(200);
    const bindingBody = { participantId: guest.uid, source: "bluetooth", hardwareId: "bt-one", alias: "Кнопка 1" };
    expect((await call("PUT", "/api/sessions/hw1/hardware-bindings/bind1", guest.cookie, bindingBody)).statusCode).toBe(403);
    const bound = await call("PUT", "/api/sessions/hw1/hardware-bindings/bind1", host, bindingBody);
    expect(bound.statusCode, bound.body).toBe(200);
    expect(bound.json()).toMatchObject({ id: "bind1", sessionId: "hw1", participantId: guest.uid, source: "bluetooth", hardwareId: "bt-one" });
    expect((await call("GET", "/api/sessions/hw1/hardware-bindings", guest.cookie)).statusCode).toBe(403);
    expect((await call("GET", "/api/sessions/hw1/hardware-bindings", host)).json()).toHaveLength(1);

    // До открытия подходящего шага ведущий тоже получает отказ; гость не может подделать аппаратное нажатие.
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind1", eventId: "event0" })).json()).toEqual({ result: "rejected" });
    await call("POST", "/api/sessions/hw1/phase", host, { phase: "playing" });
    expect((await call("POST", "/api/sessions/hw1/apply", host, { state: { stage: "question", startedAt: "server", result: { buzz: {} } } })).statusCode).toBe(200);
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", guest.cookie, { bindingId: "bind1", eventId: "event1" })).statusCode).toBe(403);
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind1", eventId: "event1" })).json()).toEqual({ result: "sent" });
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind1", eventId: "event1" })).json()).toEqual({ result: "duplicate" });
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind1", eventId: "event2" })).json()).toEqual({ result: "rejected" });
    const answers = (await call("GET", "/api/sessions/hw1/answers/0", host)).json();
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ pid: guest.uid, uid: guest.uid, value: { buzz: true }, source: "bluetooth" });

    // Новая кнопка участника заменяет прежнюю; после очистки шага работает уже только новая.
    expect((await call("PUT", "/api/sessions/hw1/hardware-bindings/bind2", host, { ...bindingBody, source: "usb", hardwareId: "usb-one", alias: "USB №1" })).statusCode).toBe(200);
    expect((await call("GET", "/api/sessions/hw1/hardware-bindings", host)).json()).toHaveLength(1);
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind1", eventId: "event3" })).json()).toEqual({ result: "rejected" });
    await call("DELETE", "/api/sessions/hw1/answers/0", host);
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind2", eventId: "event4" })).json()).toEqual({ result: "sent" });
    await call("DELETE", "/api/sessions/hw1/hardware-bindings/bind2", host);
    expect((await call("POST", "/api/sessions/hw1/hardware-buzz", host, { bindingId: "bind2", eventId: "event5" })).json()).toEqual({ result: "rejected" });
  });

  it("физическая кнопка не отвечает на обычный вопрос квиза", async () => {
    await newSession("hw2", "solo", { title: "Квиз", content: { questions: [{ kind: "choice" }] } });
    const guest = await device();
    await call("POST", `/api/sessions/hw2/participants/${guest.uid}/join`, guest.cookie, { name: "Боря", teamId: null });
    await call("PUT", "/api/sessions/hw2/hardware-bindings/bind-normal", host, { participantId: guest.uid, source: "usb", hardwareId: "usb-normal", alias: "USB" });
    await call("POST", "/api/sessions/hw2/phase", host, { phase: "playing" });
    await call("POST", "/api/sessions/hw2/apply", host, { state: { stage: "question", startedAt: "server", timeLimit: 20 } });
    expect((await call("POST", "/api/sessions/hw2/hardware-buzz", host, { bindingId: "bind-normal", eventId: "normal-event" })).json()).toEqual({ result: "rejected" });
    expect((await call("GET", "/api/sessions/hw2/answers/0", host)).json()).toEqual([]);
  });

  it("физические кнопки: одновременные нажатия не теряются, один eventId не дублируется", async () => {
    await newSession("hw3", "solo", { title: "Квиз", content: { questions: [{ kind: "buzz" }] } });
    const first = await device();
    const second = await device();
    await call("POST", `/api/sessions/hw3/participants/${first.uid}/join`, first.cookie, { name: "Аня", teamId: null });
    await call("POST", `/api/sessions/hw3/participants/${second.uid}/join`, second.cookie, { name: "Боря", teamId: null });
    await call("PUT", "/api/sessions/hw3/hardware-bindings/hw-first", host, { participantId: first.uid, source: "bluetooth", hardwareId: "bt-first", alias: "BT 1" });
    await call("PUT", "/api/sessions/hw3/hardware-bindings/hw-second", host, { participantId: second.uid, source: "usb", hardwareId: "usb-second", alias: "USB 2" });
    await call("POST", "/api/sessions/hw3/phase", host, { phase: "playing" });
    await call("POST", "/api/sessions/hw3/apply", host, { state: { stage: "question", startedAt: "server", result: { buzz: {} } } });
    const both = await Promise.all([
      call("POST", "/api/sessions/hw3/hardware-buzz", host, { bindingId: "hw-first", eventId: "parallel-first" }),
      call("POST", "/api/sessions/hw3/hardware-buzz", host, { bindingId: "hw-second", eventId: "parallel-second" }),
    ]);
    expect(both.map((res) => res.json()).sort((a, b) => String(a.result).localeCompare(String(b.result)))).toEqual([{ result: "sent" }, { result: "sent" }]);
    expect((await call("GET", "/api/sessions/hw3/answers/0", host)).json()).toHaveLength(2);

    const duplicate = await Promise.all([
      call("POST", "/api/sessions/hw3/hardware-buzz", host, { bindingId: "hw-first", eventId: "parallel-first" }),
      call("POST", "/api/sessions/hw3/hardware-buzz", host, { bindingId: "hw-first", eventId: "parallel-first" }),
    ]);
    expect(duplicate.map((res) => res.json())).toEqual([{ result: "duplicate" }, { result: "duplicate" }]);
    expect((await call("GET", "/api/sessions/hw3/answers/0", host)).json()).toHaveLength(2);
  });

  it("часы сервера", async () => {
    expect((await call("GET", "/api/time", "")).json()).toEqual({ now: clock });
  });

  it("поток событий: снимок сразу, затем изменения пульта", async () => {
    await newSession("live1");
    const guest = await device();
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const controller = new AbortController();
    const res = await fetch(`${address}/api/stream/session/live1`, { headers: { cookie: guest.cookie }, signal: controller.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    async function nextEvent(): Promise<{ type: string; [key: string]: unknown }> {
      for (;;) {
        const end = buffer.indexOf("\n\n");
        if (end >= 0) {
          const chunk = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const data = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (data) return JSON.parse(data.slice(6));
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("поток закрыт");
        buffer += decoder.decode(value, { stream: true });
      }
    }
    const snapshot = await nextEvent();
    expect(snapshot).toMatchObject({ type: "snapshot", session: { id: "live1", state: { phase: "lobby" } } });
    await call("POST", "/api/sessions/live1/apply", host, { state: { phase: "playing", step: 1 }, leaderboard: { p1: { name: "Аня", kind: "player", score: 0 } } });
    const patch = await nextEvent();
    expect(patch).toMatchObject({ type: "patch", state: { phase: "playing", step: 1 }, leaderboard: { p1: { name: "Аня", kind: "player", score: 0 } } });
    expect(patch.version).toBeGreaterThan((snapshot.session as { version: number }).version);
    controller.abort();
  });
});
