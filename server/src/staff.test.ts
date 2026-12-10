import { resolve } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setAdminPassword } from "./admin-password";
import { buildApp } from "./app";
import { migrate } from "./migrate";
import { snapshot as bubSnapshot0 } from "../../src/mechanics/bublikator/rules/game";
import { World } from "../../src/mechanics/bublikator/rules/world.test-kit";
import type { RoomManager } from "./room";
import { cleanText } from "./staff";
import { emptyStaffProfile, type StaffDirectory, type StaffStyle, type Tariff } from "../../src/core/agencyStaff";

describe("комментарий к баллам", () => {
  it("одной строкой, без управляющих символов, до 200", () => {
    expect(cleanText("  Отличный\nотзыв\u0007 ")).toBe("Отличный отзыв");
    expect(cleanText(5)).toBe("");
    expect(cleanText("а".repeat(300)).length).toBe(200);
  });
});

const MINUTE = 60_000;

// Нужна настоящая PostgreSQL: в CI — сервис, локально — TEST_DATABASE_URL. Своя схема.
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("квалификация, стаж и баллы на PostgreSQL", () => {
  const SCHEMA = "staff_test";
  const admin = postgres(url ?? "", { max: 1, onnotice: () => {} });
  const sql = postgres(url ?? "", { max: 3, onnotice: () => {}, connection: { search_path: SCHEMA } });
  const HOST = "games.test";
  let clock = Date.parse("2026-10-07T12:00:00Z");
  let manager: RoomManager | null = null;
  const app = buildApp({
    version: "t",
    publicDir: null,
    checkDatabase: async () => true,
    sql,
    auth: { limits: { perAccount: 1000, perIp: 1000, deviceDelayMs: () => 0 } },
    live: { now: () => clock, keepAliveMs: 60_000 },
    rooms: { now: () => clock, loopMs: 0, onManager: (m) => (manager = m) },
  });
  let owner = "";
  let anna = "";
  let annaId = "";

  const cookieOf = (res: { headers: Record<string, unknown> }) => {
    const raw = res.headers["set-cookie"];
    return (Array.isArray(raw) ? String(raw[0]) : String(raw ?? "")).split(";")[0] ?? "";
  };
  const headers = (cookie: string) => ({ host: HOST, "x-joyrest": "1", origin: `https://${HOST}`, cookie });
  const post = (path: string, cookie: string, payload: object = {}) => app.inject({ method: "POST", url: path, headers: headers(cookie), payload });
  const get = (path: string, cookie: string) => app.inject({ method: "GET", url: path, headers: { host: HOST, cookie } });
  const put = (path: string, cookie: string, payload: object) => app.inject({ method: "PUT", url: path, headers: headers(cookie), payload });
  const login = async (email: string, password: string) => cookieOf(await post("/api/auth/login", "", { email, password }));

  /** Игра ведущей Анны: phones телефонов, minutes минут от «Начать игру» до «Завершить». */
  async function playGame(id: string, phones: number, minutes: number, answered = 3) {
    expect((await post("/api/sessions", anna, { id, gameTitle: "Квиз", mechanic: "quiz", playMode: "solo" })).statusCode).toBe(200);
    for (let i = 0; i < phones; i++) {
      const device = await post("/api/auth/device", "", {});
      const cookie = cookieOf(device);
      const uid = device.json().uid as string;
      expect((await post(`/api/sessions/${id}/participants/${uid}/join`, cookie, { name: `Гость ${i}` })).statusCode).toBe(200);
      for (let step = 0; step < answered; step++) {
        await sql`insert into answers (session_id, step, pid, uid, value) values (${id}, ${step}, ${uid}, ${uid}, ${sql.json(0)})`;
      }
    }
    // Как кнопка «Начать игру» на пульте: /apply из лобби (время начала ставит сервер).
    expect((await post(`/api/sessions/${id}/apply`, anna, { state: { phase: "playing", step: 0, stage: "ready" }, expect: { phase: "lobby" } })).statusCode).toBe(200);
    clock += minutes * MINUTE;
    expect((await post(`/api/sessions/${id}/finish`, anna, { participantsCount: 999 })).statusCode).toBe(200);
  }

  /** Снимок комнаты «Бубликатора» из 3 перелётов: до конца и пьедестал / «Сразу к награждению» после 1-го / посреди 1-го. */
  function bubSnapshot(end: "end" | "skip" | "mid"): object {
    const w = new World({ players: 6, content: { legs: 3, saboteur: false, events: { meteor: false, pull: false, sos: false, captain: false } } });
    w.toFlight();
    const finishLeg = () => {
      const leg = w.s.leg;
      if (leg) {
        leg.event = null;
        leg.schedule = [];
        leg.flight = leg.duration;
      }
      w.advance(500);
    };
    if (end !== "mid") {
      finishLeg();
      if (end === "skip") w.ok("podium");
      else {
        for (let i = 1; i < 3; i++) {
          w.ok("next");
          w.advance(5100);
          finishLeg();
        }
        w.ok("next");
      }
    }
    expect(w.s.phase).toBe(end === "mid" ? "leg" : "podium");
    return { v: 1, game: "bublikator", key: "bublikator", seed: "s", state: bubSnapshot0(w.s), savedAt: 0, version: 1 };
  }

  /**
   * Игра в игровой комнате («Бубликатор»): phones телефонов; rounds — в скольких перелётах игра приняла действия каждого; end —
   * как кончилась игра (снимок комнаты; null — снимка нет). `inMemory` — отметки и снимок ещё в памяти комнаты: в базу они
   * попадают, только когда «Завершить игру» попросит комнату дописать их.
   */
  async function playRoomGame(id: string, o: { phones: number; minutes: number; rounds: number; answered?: number; end?: "end" | "skip" | "mid" | null; inMemory?: boolean }) {
    const { phones, minutes, rounds, answered = 0, end = "end", inMemory = false } = o;
    const pending: string[] = [];
    expect((await post("/api/sessions", anna, { id, gameTitle: "Бубликатор", mechanic: "bublikator", playMode: "solo" })).statusCode).toBe(200);
    for (let i = 0; i < phones; i++) {
      const device = await post("/api/auth/device", "", {});
      const cookie = cookieOf(device);
      const uid = device.json().uid as string;
      expect((await post(`/api/sessions/${id}/participants/${uid}/join`, cookie, { name: `Гость ${i}` })).statusCode).toBe(200);
      // Так пишет комната (`room_play`): одна строка на телефон и перелёт.
      if (inMemory) pending.push(uid);
      else for (let unit = 0; unit < rounds; unit++) await sql`insert into room_play (session_id, pid, unit) values (${id}, ${uid}, ${unit}) on conflict do nothing`;
      // Ответы «шагов» у игры в комнате не в счёт (их там и не бывает).
      for (let step = 0; step < answered; step++) await sql`insert into answers (session_id, step, pid, uid, value) values (${id}, ${step}, ${uid}, ${uid}, ${sql.json(0)})`;
    }
    const writeSnapshot = async () => {
      if (end !== null) await sql`insert into room_snapshots (session_id, data, version) values (${id}, ${sql.json(bubSnapshot(end) as never)}, 1) on conflict (session_id) do update set data = excluded.data`;
    };
    if (!inMemory) await writeSnapshot();
    expect((await post(`/api/sessions/${id}/apply`, anna, { state: { phase: "playing", step: 0, stage: "ready" }, expect: { phase: "lobby" } })).statusCode).toBe(200);
    clock += minutes * MINUTE;
    // Комната пишет отметки и снимок из памяти не сразу (раз в 5–10 с и при выгрузке) — здесь с задержкой, как медленная база.
    const stop = manager?.hub.onFlush(async (sessionId) => {
      if (sessionId !== id || !inMemory) return;
      await new Promise((r) => setTimeout(r, 30));
      for (const uid of pending) for (let unit = 0; unit < rounds; unit++) await sql`insert into room_play (session_id, pid, unit) values (${id}, ${uid}, ${unit}) on conflict do nothing`;
      await writeSnapshot();
    });
    expect((await post(`/api/sessions/${id}/finish`, anna, { participantsCount: 999 })).statusCode).toBe(200);
    stop?.();
  }

  beforeAll(async () => {
    await admin.unsafe(`drop schema if exists ${SCHEMA} cascade`);
    await admin.unsafe(`create schema ${SCHEMA}`);
    await migrate(sql, resolve(import.meta.dirname, "../migrations"));
    await setAdminPassword(sql, "owner@example.com", "пароль-владельца-12");
    owner = await login("owner@example.com", "пароль-владельца-12");
    const created = (await post("/api/users", owner, { email: "anna@example.com", name: "Анна" })).json();
    annaId = created.account.uid;
    anna = await login("anna@example.com", created.temporaryPassword);
  });

  afterAll(async () => {
    await app.close();
    await sql.end();
    await admin.unsafe(`drop schema if exists ${SCHEMA} cascade`);
    await admin.end();
  });

  it("квалификацию и «опыт с» ставит только владелец; ведущий видит их в профиле", async () => {
    expect((await post(`/api/users/${annaId}/level`, anna, { level: "top", experienceSince: null })).statusCode).toBe(403);
    expect((await post(`/api/users/${annaId}/level`, owner, { level: "boss", experienceSince: null })).statusCode).toBe(400);
    expect((await post(`/api/users/${annaId}/level`, owner, { level: "novice", experienceSince: "2099-01-01" })).statusCode).toBe(400);
    expect((await post(`/api/users/${annaId}/level`, owner, { level: "novice", experienceSince: "2025-03-01" })).statusCode).toBe(200);
    const me = (await get("/api/auth/me", anna)).json();
    expect(me.profile.level).toBe("novice");
    expect(new Date(me.profile.experienceSince).toISOString().slice(0, 10)).toBe("2025-03-01");
    // Снять уровень, стаж — с даты добавления.
    await post(`/api/users/${annaId}/level`, owner, { level: null, experienceSince: null });
    const again = (await get("/api/auth/me", anna)).json();
    expect(again.profile.level).toBeNull();
    expect(typeof again.profile.experienceSince).toBe("number");
  });

  it("внутренняя карточка хранит тарифы и стили отдельно от профиля и проверяет версию", async () => {
    const directory = "/api/staff/profiles";
    const stylesPath = "/api/staff/styles";
    const path = `${directory}/${annaId}`;
    expect((await get(directory, "")).statusCode).toBe(401);
    expect((await get(directory, anna)).statusCode).toBe(403);
    expect((await put(path, anna, emptyStaffProfile)).statusCode).toBe(403);
    expect((await post(stylesPath, anna, { name: "Другой" })).statusCode).toBe(403);
    const existing = await get(directory, owner);
    expect(existing.headers["cache-control"]).toBe("no-store");
    expect(existing.json<StaffDirectory>().members.find((m) => m.uid === annaId)?.profile).toEqual(emptyStaffProfile);
    expect(existing.json<StaffDirectory>().styles).toHaveLength(12);
    const added = await post(stylesPath, owner, { name: "Игровой  формат" });
    expect(added.statusCode).toBe(200);
    const { id } = added.json<StaffStyle>();
    expect((await post(stylesPath, owner, { name: "игровой формат" })).statusCode).toBe(409);
    expect((await put(`${stylesPath}/${id}`, owner, { name: "Командный формат" })).json()).toEqual({ id, name: "Командный формат" });

    let profile = { ...emptyStaffProfile, styles: [id], note: "Внутреннее примечание", experience: "oneToThree" as const, transport: "no" as const };
    const tariffs: Array<Tariff | null> = [
      { kind: "hour", kopecks: 400000 }, { kind: "event", kopecks: 800000 }, { kind: "order", kopecks: 0 },
      { kind: "percent", basisPoints: 500 }, { kind: "mixed", kopecks: 150000, basisPoints: 750 }, null,
    ];
    for (const tariff of tariffs) {
      const request = { ...profile, tariff };
      const saved = await put(path, owner, request);
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.json()).toMatchObject({ ...request, revision: profile.revision + 1 });
      expect((await put(path, owner, request)).statusCode).toBe(409);
      profile = saved.json();
      const loaded = (await get(directory, owner)).json<StaffDirectory>();
      expect(loaded.members.find((m) => m.uid === annaId)?.profile.tariff).toEqual(tariff);
    }
    expect((await put(path, owner, { ...profile, styles: ["missing"] })).statusCode).toBe(400);
    expect((await put(path, owner, { ...profile, tariff: { kind: "percent", basisPoints: 10100 } })).statusCode).toBe(400);
    expect((await get("/api/team", anna)).body).not.toContain("Внутреннее примечание");
    expect((await get("/api/auth/me", anna)).body).not.toContain("Внутреннее примечание");
  });

  it("баллы за игру: больше 10 телефонов и не меньше 40 минут; одна запись на сессию", async () => {
    await playGame("short", 12, 30);
    await playGame("small", 10, 60);
    await playGame("ok", 11, 45);
    // Телефоны подключились, но ответили меньше чем на 3 вопроса — не засчитываются.
    await playGame("idle", 30, 60, 2);
    // Повторное «Завершить» ничего не добавляет.
    await post("/api/sessions/ok/finish", anna, {});
    const rows = await sql<{ session_id: string; points: string }[]>`select session_id, points::text as points from host_points where host_id = ${annaId}`;
    expect(rows).toEqual([{ session_id: "ok", points: "1.0" }]);
  });

  it("баллы за «Бубликатор» (решения владельца 13 ноября 2026): сыграна до конца вместо 40 минут; телефон играл хотя бы в 2 перелётах", async () => {
    // 11 телефонов играли в двух перелётах, все 3 перелёта и пьедестал — балл.
    await playRoomGame("bub-ok", { phones: 11, minutes: 45, rounds: 2 });
    // Сыграна до конца за 25 минут — тоже балл: 40 минут для игры комнаты не нужны.
    await playRoomGame("bub-fast", { phones: 30, minutes: 25, rounds: 3 });
    // «Сразу к награждению» после 1-го перелёта из 3 — нет балла, сколько бы ни шла игра.
    await playRoomGame("bub-skip", { phones: 30, minutes: 90, rounds: 2, end: "skip" });
    // «Завершить игру досрочно» посреди перелёта — нет.
    await playRoomGame("bub-mid", { phones: 30, minutes: 90, rounds: 2, end: "mid" });
    // Снимка комнаты нет (комната не поднималась) — нет: сервер решает только по своим данным.
    await playRoomGame("bub-none", { phones: 30, minutes: 90, rounds: 3, end: null });
    // 30 телефонов, но каждый — только в одном перелёте: не засчитывается.
    await playRoomGame("bub-one", { phones: 30, minutes: 60, rounds: 1 });
    // Ответы «вопросов» у игры в комнате не считаются: без перелётов — нет балла.
    await playRoomGame("bub-answers", { phones: 30, minutes: 60, rounds: 0, answered: 3 });
    // 10 телефонов — мало.
    await playRoomGame("bub-ten", { phones: 10, minutes: 60, rounds: 3 });
    // Отметки и снимок ещё в памяти комнаты: «Завершить игру» дожидается, пока она их допишет, и только потом считает баллы
    // (проверка 2d, №3).
    await playRoomGame("bub-late", { phones: 11, minutes: 45, rounds: 2, inMemory: true });
    const rows = await sql<{ session_id: string; points: string }[]>`select session_id, points::text as points from host_points where host_id = ${annaId} and session_id like 'bub-%' order by session_id`;
    expect(rows).toEqual([
      { session_id: "bub-fast", points: "2.0" },
      { session_id: "bub-late", points: "1.0" },
      { session_id: "bub-ok", points: "1.0" },
    ]);
    // Следующая проверка считает сумму баллов Анны — этот балл ей не нужен.
    await sql`delete from host_points where session_id like 'bub-%'`;
  });

  it("баллы видит только владелец; ручные — шаг 0,5 и комментарий", async () => {
    expect((await get(`/api/users/${annaId}/points`, anna)).statusCode).toBe(403);
    expect((await post(`/api/users/${annaId}/points`, owner, { id: "m1", points: 0.3, reason: "x" })).statusCode).toBe(400);
    expect((await post(`/api/users/${annaId}/points`, owner, { id: "m1", points: 2, reason: "  " })).statusCode).toBe(400);
    expect((await post(`/api/users/${annaId}/points`, owner, { id: "m1", points: 2.5, reason: "Отзыв клиента" })).statusCode).toBe(200);
    // Повтор того же запроса — не дважды.
    await post(`/api/users/${annaId}/points`, owner, { id: "m1", points: 2.5, reason: "Отзыв клиента" });
    await post(`/api/users/${annaId}/points`, owner, { id: "m2", points: -0.5, reason: "Опоздание" });
    const history = (await get(`/api/users/${annaId}/points`, owner)).json();
    expect(history.total).toBe(3);
    expect(history.items.map((i: { points: number; kind: string }) => [i.points, i.kind]).sort()).toEqual([
      [-0.5, "manual"],
      [1, "game"],
      [2.5, "manual"],
    ]);
    const hosts = (await get("/api/users", owner)).json() as Array<{ uid: string; points: number }>;
    expect(hosts.find((h) => h.uid === annaId)?.points).toBe(3);
    // Ведущему сумма баллов не приходит.
    expect((await get("/api/auth/me", anna)).json().profile.points).toBeUndefined();
  });
});
