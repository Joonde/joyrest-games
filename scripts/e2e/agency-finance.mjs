// Приёмка закрытого калькулятора на локальном HTTPS с синтетическими аккаунтами.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const base = new URL(process.env.E2E_BASE ?? "http://invalid.local");
assert.equal(base.protocol, "https:");
assert.equal(base.hostname, "127.0.0.1");
const ownerEmail = process.env.E2E_ADMIN_EMAIL;
const ownerPassword = process.env.E2E_ADMIN_PASSWORD;
assert.ok(ownerEmail && ownerPassword);

async function request(method, path, cookie, body, status = 200) {
  const res = await fetch(new URL(path, base), { method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), "X-JoyRest": "1", Origin: base.origin, Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal(res.status, status, `${method} ${path}`);
  return res;
}

async function login(email, password) {
  const res = await request("POST", "/api/auth/login", "", { email, password });
  const line = res.headers.getSetCookie().find((item) => item.startsWith("__Host-jr_s="));
  assert.ok(line);
  return line.split(";")[0];
}

const owner = await login(ownerEmail, ownerPassword);
const suffix = randomUUID().slice(0, 8);
async function addStaff(profession, name) {
  const email = `finance-${profession}-${suffix}@example.com`;
  const { account, temporaryPassword } = await (await request("POST", "/api/users", owner, { email, name, profession })).json();
  const cookie = await login(email, temporaryPassword);
  await request("POST", "/api/auth/password", cookie, { currentPassword: temporaryPassword, newPassword: temporaryPassword });
  return { uid: account.uid, cookie, name };
}

const first = await addStaff("host", `Ведущий расчёта ${suffix}`);
const manager = await addStaff("sales", `Менеджер расчёта ${suffix}`);
const profile = { revision: 0, experience: null, transport: null, styles: [], note: "" };
await request("PUT", `/api/staff/profiles/${first.uid}`, owner, { ...profile, tariff: { kind: "hour", kopecks: 400_000 } });
await request("PUT", `/api/staff/profiles/${manager.uid}`, owner, { ...profile, tariff: { kind: "order", kopecks: 150_000 } });
const day = new Date(Date.now() + 3 * 3_600_000 + 2 * 86_400_000).toISOString().slice(0, 10);
const event = { id: `finance-${suffix}`, day, start: 1080, end: 1200, hostId: first.uid, title: `Вечер ${suffix}`, guests: 22,
  price: 40000, clientName: "Закрытый тестовый клиент", place: "Площадка", program: { formats: ["Квиз"], addons: ["Призы и медали"] } };
await request("POST", "/api/events", owner, event);

const chromiumPath = process.env.AGENCY_QA_CHROMIUM;
const browser = await chromium.launch(chromiumPath ? { executablePath: chromiumPath, ignoreDefaultArgs: ["--headless=old"],
  args: ["--no-sandbox", "--no-zygote", "--disable-dev-shm-usage"] } : {});

async function pageFor(cookie, viewport, isMobile = false) {
  const ctx = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, locale: "ru-RU", ignoreHTTPSErrors: true });
  await ctx.route(/^https?:\/\//, (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await ctx.addCookies([{ name: "__Host-jr_s", value: cookie.split("=")[1], url: base.origin, secure: true, httpOnly: true }]);
  return ctx.newPage();
}

async function visible(locator) { await locator.waitFor({ state: "visible", timeout: 20_000 }); }

async function metric(page, label, expected) {
  const value = page.locator(".finance-metrics > div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd");
  await visible(value);
  assert.equal((await value.innerText()).replace(/\s/gu, ""), expected);
}

try {
  const page = await pageFor(owner, { width: 1366, height: 900 });
  await page.goto(new URL(`/studio/calendar?tab=events&event=${event.id}`, base).href);
  const card = page.locator(`[data-event-card="${event.id}"]`);
  await card.getByRole("link", { name: "Финансовый калькулятор", exact: true }).click({ timeout: 20_000 });
  await visible(page.getByRole("heading", { name: "Экономика мероприятия" }));
  assert.equal(await page.getByLabel("Название", { exact: true }).inputValue(), event.title);
  assert.equal(await page.getByLabel("Дата мероприятия", { exact: true }).inputValue(), day);
  await metric(page, "Выручка", "40000,00₽");
  await metric(page, "Ведущие", "8000,00₽");
  assert.equal(await page.getByText(event.clientName, { exact: true }).count(), 0);

  const team = page.getByRole("region", { name: "Команда и вознаграждения" });
  await team.getByLabel("Участник команды").selectOption(manager.uid);
  await team.getByRole("button", { name: "Добавить сотрудника" }).click();
  await team.getByRole("button", { name: "Добавить внешнего специалиста" }).click();
  const external = team.locator(".finance-line").last();
  await external.getByLabel("Имя специалиста").fill("Второй ведущий");
  await external.getByLabel("Группа расходов").selectOption("host");
  await external.getByLabel("Способ оплаты").selectOption("hour");
  await external.getByLabel("Ставка, ₽", { exact: true }).fill("3500");
  const extras = page.getByRole("region", { name: "Дополнительные расходы" });
  for (const [title, price] of [["Транспорт", "2000"], ["Оборудование", "5000"]]) {
    await extras.getByRole("button", { name: "Добавить расход", exact: true }).click();
    const row = extras.locator(".finance-line").last();
    await row.getByLabel("Название расхода").fill(title);
    await row.getByLabel("Цена единицы, ₽", { exact: true }).fill(price);
  }
  await metric(page, "Себестоимость", "23500,00₽");
  await metric(page, "Расчётная прибыль", "16500,00₽");
  await metric(page, "Маржинальность", "41,25%");
  await metric(page, "Наценка на себестоимость", "70,21%");
  await page.getByRole("button", { name: "Сохранить расчёт", exact: true }).click();
  await page.waitForURL(/\?draft=/u);
  await page.reload();
  await metric(page, "Себестоимость", "23500,00₽");

  await request("PUT", `/api/staff/profiles/${first.uid}`, owner, { ...profile, revision: 1, tariff: { kind: "hour", kopecks: 500_000 } });
  const mobile = await pageFor(owner, { width: 390, height: 844 }, true);
  await mobile.goto(page.url());
  await metric(mobile, "Себестоимость", "23500,00₽");
  const size = await mobile.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  assert.equal(size[0], size[1], "горизонтальная прокрутка на телефоне");
  await mobile.getByRole("button", { name: "Обновить цены и тарифы", exact: true }).click();
  await visible(mobile.getByText("Справочные цены и тарифы обновлены в черновике."));
  await metric(mobile, "Себестоимость", "25500,00₽");
  await mobile.getByRole("button", { name: "Сохранить копию", exact: true }).click();
  await mobile.waitForURL((value) => value.searchParams.has("draft") && value.href !== page.url());
  await metric(mobile, "Себестоимость", "25500,00₽");
  assert.equal(await mobile.getByLabel("Название", { exact: true }).inputValue(), `${event.title} (копия)`);
  await page.reload();
  await metric(page, "Себестоимость", "23500,00₽");
  await mobile.getByRole("button", { name: "Удалить расчёт", exact: true }).click();
  await mobile.getByRole("dialog").getByRole("button", { name: "Удалить расчёт", exact: true }).click();
  await mobile.waitForURL((value) => !value.searchParams.has("draft"));

  const staffPage = await pageFor(manager.cookie, { width: 390, height: 844 }, true);
  await staffPage.goto(page.url());
  await visible(staffPage.getByText("Финансовый калькулятор доступен администратору агентства."));
  await request("GET", `/api/finance/drafts/${new URL(page.url()).searchParams.get("draft")}`, manager.cookie, undefined, 403);
  console.log("Контрольный расчёт, открытие из мероприятия, история, обновление тарифов, копия, удаление и разграничение доступа прошли.");
} finally {
  await browser.close();
}
