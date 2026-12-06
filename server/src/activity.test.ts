import { resolve } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActivityPage } from "../../src/core/activity";
import { ADMIN_UID } from "../../src/data/config";
import { cleanupActivity } from "./activity";
import { setAdminPassword } from "./admin-password";
import { buildApp } from "./app";
import { migrate } from "./migrate";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("журнал действий на PostgreSQL", () => {
  const schema = "studio_activity_test";
  const admin = postgres(url ?? "", { max: 1, onnotice: () => undefined });
  const sql = postgres(url ?? "", { max: 3, onnotice: () => undefined, connection: { search_path: schema } });
  const app = buildApp({ version: "test-activity", publicDir: null, checkDatabase: async () => true, sql });
  const host = "games.test";
  let owner = "";
  let staff = "";
  const password = "owner-test-only-126";

  const get = (path: string, cookie = owner) => app.inject({ method: "GET", url: path, headers: { host, cookie } });
  const post = (path: string, payload: object, cookie = owner, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url: path, headers: { host, origin: `https://${host}`, "x-joyrest": "1", cookie, ...headers }, payload });

  async function login(email: string, pass: string) {
    const result = await post("/api/auth/login", { email, password: pass }, "");
    expect(result.statusCode, result.body).toBe(200);
    const cookie = result.cookies.find((c) => c.name === "__Host-jr_s");
    return `${cookie?.name}=${cookie?.value}`;
  }

  async function page(query = ""): Promise<ActivityPage> {
    const response = await get(`/api/activity${query}`);
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  }

  beforeAll(async () => {
    await admin.unsafe(`create schema ${schema}`);
    await migrate(sql, resolve(import.meta.dirname, "../migrations"));
    await setAdminPassword(sql, "owner@example.test", password);
    owner = await login("owner@example.test", password);
    const created = await post("/api/users", { email: "staff@example.test", name: "Ведущий" });
    expect(created.statusCode, created.body).toBe(200);
    staff = await login("staff@example.test", created.json().temporaryPassword);
  });

  afterAll(async () => {
    await app.close();
    await sql.end();
    await admin.unsafe(`drop schema if exists ${schema} cascade`);
    await admin.end();
  });

  it("владелец видит действия по сотруднику, запросу и клиенту, ведущий и гость не читают журнал", async () => {
    expect((await get("/api/activity", "")).statusCode).toBe(401);
    expect((await get("/api/activity", staff)).statusCode).toBe(403);
    expect((await page(`?category=accounts&actor=${ADMIN_UID}`)).entries.map((row) => row.action)).toEqual(["accountCreate", "login"]);
    const client = await post("/api/clients", { id: "activity-client", name: "Имя только в клиентской базе", phone: "+7 999 111-22-33" }, owner,
      { "request-id": "injected-request-id" });
    expect(client.statusCode, client.body).toBe(200);
    const requestId = client.headers["x-joyrest-request-id"];
    expect(requestId).toMatch(/^req-/);
    const found = await page("?category=clients&q=activity-client");
    expect(found.entries).toMatchObject([{ action: "clientSave", actorId: ADMIN_UID, subjectId: "activity-client", requestId, status: 200 }]);
    expect(JSON.stringify(found)).not.toContain("Имя только в клиентской базе");
    expect(JSON.stringify(found)).not.toContain("111-22-33");
    expect((await page(`?q=${requestId}`)).entries).toEqual(found.entries);
    expect((await get("/api/activity?before=9999999999999999999")).statusCode).toBe(400);
  });

  it("отмечает предоплату и записывает скрытие и возврат уведомления отдельно", async () => {
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const saved = await post("/api/events", { id: "activity-event", hostId: ADMIN_UID, day, title: "Корпоратив", start: 1080, end: 1200, prepaid: true, price: 25000 });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await page("?q=activity-event")).entries).toMatchObject([{ action: "eventPrepaid", actorId: ADMIN_UID }]);
    await sql`insert into clients (id, name) values ('activity-notice-client', 'Клиент для уведомления')`;
    await sql`insert into client_contacts (id, client_id, source) values ('activity-notice', 'activity-notice-client', 'site')`;
    const notice = (await get("/api/notices")).json().items.find((n: { id: string }) => n.id === "activity-notice");
    expect(notice).toBeDefined();
    for (const hidden of [true, false]) {
      expect((await post("/api/notices/hidden", { id: notice.id, at: notice.at, hidden })).statusCode).toBe(200);
    }
    expect((await page("?q=activity-notice")).entries.map((row) => row.action)).toEqual(["noticeRestore", "noticeHide"]);
  });

  it("связывает сбой браузера с сессией, хранит только технические поля и ограничивает повторные отчёты", async () => {
    const opened = await post("/api/sessions", { id: "activity-game", gameId: null, gameTitle: "Квиз", playMode: "solo", screenMode: "laptop", themeId: "joyrest" });
    expect(opened.statusCode, opened.body).toBe(200);
    const code = opened.json().code;
    const url = "/api/activity/fault";
    const payload = { surface: "screen", kind: "script", code, error: "TypeError", asset: "/assets/HallScreen-abcdef12.js", line: 42, column: 7, message: "Текст с личными данными" };
    expect((await post(url, payload, "", { origin: "https://different.test" })).statusCode).toBe(403);
    expect((await post(url, { ...payload, surface: "arbitrary" }, "")).statusCode).toBe(400);
    expect((await post(url, payload, "", { "user-agent": "Mozilla/5.0 (iPhone) Safari/605.1.15" })).statusCode).toBe(204);
    const found = await page(`?q=${code}`);
    expect(found.entries).toMatchObject([
      { action: "script", category: "faults", surface: "screen", subjectId: "activity-game", sessionCode: code, detail: "TypeError", location: "/assets/HallScreen-abcdef12.js:42:7", browser: "Safari · iOS" },
      { action: "sessionCreate", category: "games", subjectId: "activity-game", sessionCode: code },
    ]);
    expect(JSON.stringify(found)).not.toContain(payload.message);
    expect((await post(url, { ...payload, error: "SensitiveName", asset: "https://example.test/script.js" }, "")).statusCode).toBe(204);
    expect((await page(`?category=faults&q=${code}`)).entries[0]).toMatchObject({ detail: null, location: null });
    const conflict = await post("/api/sessions/activity-game/apply", { state: { step: 0 }, expect: { phase: "playing" } });
    expect(conflict.statusCode).toBe(409);
    expect((await page(`?q=${conflict.headers["x-joyrest-request-id"]}`)).entries).toMatchObject([
      { action: "gameRequest", category: "faults", surface: "host", status: 409, sessionCode: code, detail: "/api/sessions/:id/apply" },
    ]);
    for (let i = 0; i < 18; i++) expect((await post(url, payload, "")).statusCode).toBe(204);
    expect((await post(url, payload, "")).statusCode).toBe(429);
  });

  it("показывает историю постранично и очищает только записи старше 20 дней", async () => {
    const now = Date.now();
    const cutoff = now - 20 * 86_400_000;
    await sql`insert into studio_activity (category, action, actor_id, subject_id, at, request_id, version)
      values ('accounts', 'login', ${ADMIN_UID}, 'new-retention', ${new Date(cutoff + 60_000)}, 'fresh', 'test'),
      ('accounts', 'login', ${ADMIN_UID}, 'old-retention', ${new Date(cutoff - 60_000)}, 'expired', 'test')`;
    expect((await page("?q=old-retention")).entries).toEqual([]);
    expect((await page("?q=new-retention")).entries).toHaveLength(1);
    expect(await cleanupActivity(sql, now)).toBe(1);
    expect(await cleanupActivity(sql, now)).toBe(0);
    expect(await sql`select subject_id from studio_activity where request_id in ('fresh', 'expired')`).toEqual([{ subject_id: "new-retention" }]);
    await sql`insert into studio_activity (category, action, subject_id, request_id, version)
      select 'accounts', 'login', 'page-test', 'req-page-' || n, 'test' from generate_series(1, 53) n`;
    const first = await page("?q=page-test");
    expect(first.entries).toHaveLength(50);
    const second = await page(`?q=page-test&before=${first.next}`);
    expect(second.entries).toHaveLength(3);
    expect(second.next).toBeNull();
    expect(new Set([...first.entries, ...second.entries].map((r) => r.id)).size).toBe(53);
  });
});
