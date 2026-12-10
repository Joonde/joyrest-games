import { resolve } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyStaffProfile } from "../../src/core/agencyStaff";
import { addDays, todayMoscow } from "../../src/core/calendar";
import { newFinanceInput, type FinanceDraft, type PriceSelection } from "../../src/core/finance";
import { setAdminPassword } from "./admin-password";
import { buildApp } from "./app";
import { financeCatalog, financeQuote } from "./financePricing";
import { migrate } from "./migrate";

const selection: PriceSelection = { kind: "program", id: "quiz", day: null, tier: 1, level: "standard", weekend: false, extras: [], addons: [], extension: 0 };

it("котировка использует форматы, витринные пакеты, сезонный выезд и индивидуальные условия сайта", () => {
  expect(financeCatalog.formats.map((item) => item.id)).toContain("turnkey");
  for (const { id } of financeCatalog.formats) expect(financeQuote({ ...selection, id })).not.toBeNull();
  for (const { id, price, maxGuests } of financeCatalog.bundles) {
    expect(financeQuote({ ...selection, kind: "bundle", id, guests: maxGuests })?.standard).toBe(price);
  }
  for (const { id } of financeCatalog.addons) expect(financeQuote({ ...selection, kind: "addon", id })).not.toBeNull();
  for (const { id, hours } of financeCatalog.extensions.filter((item) => item.hours > 0)) {
    expect(financeQuote({ ...selection, kind: "extension", id })?.minutes).toBe(hours * 60);
  }
  expect(financeQuote(selection)?.standard).toBe(2_490_000);
  expect(financeQuote({ ...selection, kind: "bundle", id: "joyrest" })).toMatchObject({ standard: 2_990_000, includes: ["format:quiz", "format:game"] });
  expect(financeQuote({ ...selection, kind: "addon", id: "far", day: "2026-12-29" })?.standard).toBe(700_000);
  expect(financeQuote({ ...selection, tier: 5 })?.standard).toBeNull();
  expect(financeQuote({ ...selection, id: "missing" })).toBeNull();
});

it("применяет условия детского пакета только при подтверждённом числе участников", () => {
  const kids = { ...selection, kind: "bundle" as const, id: "kids", tier: 0 };
  expect(financeQuote({ ...kids, guests: 10 })).toMatchObject({ standard: 1_090_000, minutes: 90 });
  for (const guests of [undefined, 0, 11, 25]) {
    expect(financeQuote({ ...kids, guests })).toMatchObject({ standard: null, minutes: null });
  }
  expect(financeQuote({ ...kids, guests: 10, weekend: true })).toMatchObject({ standard: null, minutes: null });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("финансы на PostgreSQL", () => {
  const SCHEMA = "finance_test";
  const admin = postgres(url ?? "", { max: 1, onnotice: () => {} });
  const sql = postgres(url ?? "", { max: 4, connection: { search_path: SCHEMA }, onnotice: () => {} });
  const app = buildApp({ version: "finance-test", publicDir: null, checkDatabase: async () => true, sql });
  const host = "games.test";
  let owner = "";
  let manager = "";
  let uid = "";
  const prefix = "/api/finance";
  const eventId = "finance-event";
  const day = addDays(todayMoscow(), 10);
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, cookie: string, payload?: object) => app.inject({
    method, url: path, headers: { host, origin: `https://${host}`, "x-joyrest": "1", cookie }, payload,
  });

  async function login(email: string, password: string) {
    const response = await call("POST", "/api/auth/login", "", { email, password });
    expect(response.statusCode).toBe(200);
    const raw = response.headers["set-cookie"];
    return String(Array.isArray(raw) ? raw[0] : raw).split(";")[0] ?? "";
  }

  beforeAll(async () => {
    await admin.unsafe(`drop schema if exists ${SCHEMA} cascade`);
    await admin.unsafe(`create schema ${SCHEMA}`);
    await migrate(sql, resolve(import.meta.dirname, "../migrations"));
    await setAdminPassword(sql, "finance-owner@example.com", "temporary-password-12");
    owner = await login("finance-owner@example.com", "temporary-password-12");
    const added = await call("POST", "/api/users", owner, { email: "finance-manager@example.com", name: "Менеджер", profession: "sales" });
    const { account, temporaryPassword } = added.json();
    uid = account.uid;
    manager = await login("finance-manager@example.com", temporaryPassword);
    expect((await call("POST", `/api/users/${uid}/access`, owner, { role: "sales" })).statusCode).toBe(200);
    expect((await call("PUT", `/api/staff/profiles/${uid}`, owner, { ...emptyStaffProfile, tariff: { kind: "event", kopecks: 800_000 } })).statusCode).toBe(200);
    const event = await call("POST", "/api/events", owner, {
      id: eventId, hostId: uid, day, start: 1080, end: 1200, guests: 22, title: "Праздник", price: 40_000,
      clientName: "Закрытый тестовый клиент", place: "Площадка", program: { formats: ["Квиз"], addons: ["Призы и медали"], extension: "30 мин" },
    });
    expect(event.statusCode, event.body).toBe(200);
  });

  afterAll(async () => {
    await app.close();
    await sql.end();
    await admin.unsafe(`drop schema if exists ${SCHEMA} cascade`);
    await admin.end();
  });

  it("маршруты закрыты для сотрудника, источники возвращают только нужные данные", async () => {
    for (const path of ["/context", "/events", `/events/${eventId}`, "/drafts", "/drafts/check"]) {
      expect((await call("GET", prefix + path, "")).statusCode).toBe(401);
      expect((await call("GET", prefix + path, manager)).statusCode).toBe(403);
    }
    for (const method of ["PUT", "DELETE"] as const) {
      expect((await call(method, `${prefix}/drafts/check`, manager, method === "PUT" ? {} : undefined)).statusCode).toBe(403);
    }
    expect((await call("POST", `${prefix}/quotes`, manager, { selections: [selection] })).statusCode).toBe(403);
    const context = await call("GET", `${prefix}/context`, owner);
    expect(context.headers["cache-control"]).toBe("no-store");
    expect(context.json().people.find((person: { uid: string }) => person.uid === uid)).toMatchObject({ role: "sales", tariff: { kind: "event", kopecks: 800_000 } });
    const event = await call("GET", `${prefix}/events/${eventId}`, owner);
    expect(event.json()).toMatchObject({ day, minutes: 120, guests: 22, price: 4_000_000,
      selection: { id: "quiz", tier: 1, addons: ["prize"], extension: 1 }, person: { uid } });
    expect(event.body).not.toContain("Закрытый тестовый клиент");
    expect((await call("GET", `${prefix}/events?q=${day}`, owner)).json().events).toMatchObject([{ id: eventId }]);
    expect((await call("GET", `${prefix}/events?q=${encodeURIComponent("праздник")}`, owner)).json().events).toMatchObject([{ id: eventId }]);
  });

  it("сохраняет исторические суммы и не меняет связанные записи, принимает только актуальную ревизию", async () => {
    const draft = `${prefix}/drafts/check`;
    const data = { ...newFinanceInput(), title: "Черновик", eventId, agreedTotal: 4_000_000, people: [{
      id: "person-1", uid, name: "Менеджер", role: "sales", minutes: 120, tariff: { kind: "event", kopecks: 800_000 }, base: { kind: "revenue" }, manualTariff: false,
    }] };
    const first = await call("PUT", draft, owner, { revision: 0, data });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().totals).toMatchObject({ revenue: 4_000_000, cost: 800_000, profit: 3_200_000 });
    expect((await call("PUT", `/api/staff/profiles/${uid}`, owner, { ...emptyStaffProfile, revision: 1, tariff: { kind: "event", kopecks: 2_000_000 } })).statusCode).toBe(200);
    expect((await call("POST", `/api/users/${uid}/active`, owner, { active: false })).statusCode).toBe(200);
    expect((await call("GET", `${prefix}/context`, owner)).json().people.find((person: { uid: string }) => person.uid === uid)).toBeUndefined();
    const historical = (await call("GET", draft, owner)).json<FinanceDraft>();
    expect(historical.data.people[0]?.tariff).toMatchObject({ kopecks: 800_000 });
    const updates = await Promise.all(["Окно 1", "Окно 2"].map((title) => call("PUT", draft, owner, { revision: 1, data: { ...data, title, agreedTotal: 3_900_000 } })));
    expect(updates.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect((await call("DELETE", `${draft}?revision=1`, owner)).statusCode).toBe(409);
    expect((await call("PUT", `${prefix}/drafts/copy`, owner, { revision: 0, data: { ...data, title: "Копия" } })).statusCode).toBe(200);
    expect((await call("GET", `${prefix}/drafts?q=${encodeURIComponent("КОПИЯ")}`, owner)).json().drafts).toMatchObject([{ id: "copy" }]);
    const [event] = await sql`select host_id, price, prepaid_at from events where id = ${eventId}`;
    expect(event).toMatchObject({ host_id: uid, prepaid_at: null });
    expect(Number(event?.price)).toBe(40_000);
    expect((await call("POST", `/api/events/${eventId}/cancel`, owner, {})).statusCode).toBe(200);
    expect((await call("DELETE", `/api/events/${eventId}`, owner)).statusCode).toBe(200);
    expect((await call("GET", draft, owner)).json()).toMatchObject({ eventId: null, data: { agreedTotal: 3_900_000, eventId: null }, totals: { profit: 3_100_000 } });
    expect((await call("DELETE", `${draft}?revision=2`, owner)).statusCode).toBe(200);
    expect((await call("GET", draft, owner)).statusCode).toBe(404);
  });

  it("хранит даты и автора, различает черновик и готовый расчёт, допускает сохранение убытка", async () => {
    const route = `${prefix}/drafts/status`;
    const empty = { ...newFinanceInput(), title: "Недостающие суммы", note: "Внутренняя запись" };
    expect((await call("PUT", route, owner, { revision: 0, status: "ready", data: empty })).statusCode).toBe(422);
    const stored = await call("PUT", route, owner, { revision: 0, status: "draft", data: empty });
    expect(stored.statusCode).toBe(200);
    expect(stored.json()).toMatchObject({ status: "draft", createdAt: expect.any(Number), createdBy: expect.any(String), updatedBy: expect.any(String), data: { note: empty.note } });
    const loss = { ...empty, title: "Убыточный сценарий", agreedTotal: 0, targetProfit: 100_000, expenses: [
      { id: "fixed", title: "Расход", category: "Такси", note: "", kind: "amount", quantity: 100, unit: 250_000, basisPoints: null },
    ] };
    const missingQuantity = { ...loss, expenses: [{ ...loss.expenses[0], quantity: null }] };
    expect((await call("PUT", route, owner, { revision: 1, status: "ready", data: missingQuantity })).statusCode).toBe(422);
    const savedWithoutQuantity = await call("PUT", route, owner, { revision: 1, status: "draft", data: missingQuantity });
    expect(savedWithoutQuantity.json()).toMatchObject({ status: "draft", data: { expenses: [{ quantity: null }] } });
    const ready = await call("PUT", route, owner, { revision: 2, status: "ready", data: loss });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ status: "ready", createdAt: stored.json().createdAt, totals: { profit: -250_000, suggestedProfit: 350_000, margin: null } });
  });

  it("оставляет исторический итог безубыточности до осознанного пересохранения", async () => {
    const id = "exact-price-history";
    const route = `${prefix}/drafts/${id}`;
    const data = { ...newFinanceInput(), title: "Снимок прошлой версии", agreedTotal: 4_000_000, expenses: [
      { id: "fixed", title: "Затраты", category: "Такси", note: "", kind: "amount", quantity: 100, unit: 2_000_000, basisPoints: null },
      { id: "rate", title: "Комиссия", category: "Банк", note: "", kind: "percent", quantity: 100, unit: null, basisPoints: 500 },
    ] };
    const saved = await call("PUT", route, owner, { revision: 0, status: "ready", data });
    expect(saved.json()).toMatchObject({ totals: { breakeven: 2_105_263 } });
    await sql`update agency_finance_drafts set totals = jsonb_set(totals, '{breakeven}', '2105264') where id = ${id}`;
    expect((await call("GET", route, owner)).json()).toMatchObject({ revision: 1, totals: { breakeven: 2_105_264 } });
    expect((await call("PUT", route, owner, { revision: 1, status: "ready", data })).json()).toMatchObject({ revision: 2, totals: { breakeven: 2_105_263 } });
  });
});
