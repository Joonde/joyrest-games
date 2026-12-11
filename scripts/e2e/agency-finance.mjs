// Приёмка закрытого калькулятора на локальном HTTPS с синтетическими аккаунтами.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const base = new URL(process.env.E2E_BASE ?? "http://invalid.local");
assert.equal(base.protocol, "https:");
assert.equal(base.hostname, "127.0.0.1");
const ownerEmail = process.env.E2E_ADMIN_EMAIL;
const ownerPassword = process.env.E2E_ADMIN_PASSWORD;
assert.ok(ownerEmail && ownerPassword);
const previews = process.env.FINANCE_PREVIEW_DIR;
if (previews) mkdirSync(previews, { recursive: true });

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

const first = await addStaff("host", "Виталий Сергеев");
const manager = await addStaff("sales", "Мария Орлова");
const profile = { revision: 0, experience: null, transport: null, styles: [], note: "" };
await request("PUT", `/api/staff/profiles/${first.uid}`, owner, { ...profile, tariff: { kind: "hour", kopecks: 400_000 } });
await request("PUT", `/api/staff/profiles/${manager.uid}`, owner, { ...profile, tariff: { kind: "order", kopecks: 150_000 } });
const day = new Date(Date.now() + 3 * 3_600_000 + 2 * 86_400_000).toISOString().slice(0, 10);
const event = { id: `finance-${suffix}`, day, start: 1080, end: 1200, hostId: first.uid, title: "Корпоратив · 22 гостя", guests: 22,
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
  try {
    await page.waitForFunction(({ label, expected }) => {
      const row = Array.from(document.querySelectorAll(".finance-metrics > div")).find((item) => item.querySelector("dt")?.textContent === label);
      return row?.querySelector("dd")?.textContent?.replace(/\s/gu, "").replace("−", "-") === expected;
    }, { label, expected }, { timeout: 20_000 });
  } catch (error) {
    throw new Error(`Ожидалось значение «${label}» = ${expected}`, { cause: error });
  }
}

async function screenshot(target, name) {
  if (previews) await target.screenshot({ path: join(previews, name), animations: "disabled" });
}

try {
  const page = await pageFor(owner, { width: 1440, height: 1360 });
  await page.goto(new URL(`/studio/calendar?tab=events&event=${event.id}`, base).href);
  const card = page.locator(`[data-event-card="${event.id}"]`);
  await card.getByRole("link", { name: "Финансовый калькулятор", exact: true }).click({ timeout: 20_000 });
  await visible(page.getByRole("heading", { name: "Экономика мероприятия" }));
  assert.equal(await page.getByLabel("Название", { exact: true }).inputValue(), event.title);
  assert.equal(await page.getByLabel("Дата мероприятия", { exact: true }).inputValue(), day);
  await metric(page, "Выручка", "40000,00₽");
  await metric(page, "Ведущие", "8000,00₽");
  assert.equal(await page.getByText(event.clientName, { exact: true }).count(), 0);

  const team = page.getByRole("region", { name: "Состав команды" });
  const payments = page.getByRole("region", { name: "Вознаграждения сотрудников" });
  await team.getByLabel("Имя, должность или роль").fill("Менеджер");
  await team.getByLabel("Участник команды").selectOption(manager.uid);
  await team.getByRole("button", { name: "Добавить сотрудника" }).click();
  await team.getByRole("button", { name: "Добавить внешнего специалиста" }).click();
  const external = payments.locator(".finance-line").last();
  await external.getByLabel("Имя специалиста").fill("Александр Новиков");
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
  await external.getByLabel("Рабочее время, ч", { exact: true }).fill("1,5");
  await metric(page, "Себестоимость", "21750,00₽");
  await external.locator("summary").filter({ hasText: "Доплаты и комментарий" }).click();
  await external.getByLabel("Доплата, ₽", { exact: true }).fill("500");
  await external.getByLabel("Бонус, ₽", { exact: true }).fill("1000");
  await external.getByLabel("Корректировка, ₽ (+/−)", { exact: true }).fill("-250");
  await external.getByLabel("Комментарий к оплате").fill("Подготовка сценария");
  await metric(page, "Себестоимость", "23000,00₽");
  await external.getByLabel("Доплата, ₽", { exact: true }).fill("0");
  await external.getByLabel("Бонус, ₽", { exact: true }).fill("0");
  await external.getByLabel("Корректировка, ₽ (+/−)", { exact: true }).fill("0");
  await external.getByLabel("Рабочее время, ч", { exact: true }).fill("2");
  await metric(page, "Себестоимость", "23500,00₽");

  const firstPayment = payments.locator(".finance-line").first();
  await firstPayment.locator("summary").filter({ hasText: "Заменить сотрудника" }).click();
  const changeStaff = firstPayment.getByLabel("Новый сотрудник");
  await changeStaff.selectOption(manager.uid);
  await firstPayment.getByRole("button", { name: "Заменить в расчёте" }).click();
  await metric(page, "Себестоимость", "17000,00₽");
  await changeStaff.selectOption(first.uid);
  await firstPayment.getByRole("button", { name: "Заменить в расчёте" }).click();
  await metric(page, "Себестоимость", "23500,00₽");
  assert.equal((await (await request("GET", `/api/finance/events/${event.id}`, owner)).json()).person.uid, first.uid);
  await page.getByRole("button", { name: "Сохранить расчёт", exact: true }).click();
  await page.waitForURL(/\?draft=/u);
  await page.reload();
  await metric(page, "Себестоимость", "23500,00₽");
  await screenshot(page, "01-rabochiy-raschet.png");

  await request("PUT", `/api/staff/profiles/${first.uid}`, owner, { ...profile, revision: 1, tariff: { kind: "hour", kopecks: 500_000 } });
  const mobile = await pageFor(owner, { width: 390, height: 1030 }, true);
  await mobile.goto(page.url());
  await metric(mobile, "Себестоимость", "23500,00₽");
  for (const width of [320, 390]) {
    await mobile.setViewportSize({ width, height: 1030 });
    const size = await mobile.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
    assert.equal(size[0], size[1], `горизонтальная прокрутка на телефоне при ширине ${width}`);
  }
  await screenshot(mobile.locator(".finance-totals"), "03-mobilnaya-svodka.png");
  await mobile.getByRole("button", { name: "Обновить по актуальным тарифам", exact: true }).click();
  await visible(mobile.getByRole("dialog").getByRole("heading", { name: "Обновить по актуальным тарифам?" }));
  await metric(mobile, "Себестоимость", "23500,00₽");
  await mobile.getByRole("dialog").getByRole("button", { name: "Обновить", exact: true }).click();
  await visible(mobile.getByText("Справочные цены и тарифы обновлены в черновике."));
  await metric(mobile, "Себестоимость", "25500,00₽");
  await mobile.getByRole("button", { name: "Дублировать расчёт", exact: true }).click();
  await mobile.waitForURL((value) => value.searchParams.has("draft") && value.href !== page.url());
  await metric(mobile, "Себестоимость", "25500,00₽");
  assert.equal(await mobile.getByLabel("Название", { exact: true }).inputValue(), `${event.title} (копия)`);
  await page.reload();
  await metric(page, "Себестоимость", "23500,00₽");

  const variant = await pageFor(owner, { width: 1440, height: 1720 });
  await variant.goto(mobile.url());
  await variant.getByLabel("Согласованный итог, ₽", { exact: true }).fill("18000");
  await variant.getByLabel("Корректировка цены").selectOption("markup:percent");
  await variant.getByLabel("Наценка, %", { exact: true }).fill("10");
  await metric(variant, "Выручка", "18000,00₽");
  await metric(variant, "Расчётная прибыль", "-7500,00₽");
  await visible(variant.getByText(/мероприятие является убыточным/u));
  await variant.locator("summary").filter({ hasText: "Обратный расчёт" }).click();
  await variant.getByLabel("Желаемая прибыль, ₽", { exact: true }).fill("16500");
  await variant.getByLabel("Целевая маржинальность, %", { exact: true }).fill("40");
  await visible(variant.locator(".finance-goals__sum").getByText(/42\s500,00/u));
  await variant.evaluate(() => window.scrollTo(0, 0));
  const goals = await variant.locator(".finance-goals").boundingBox();
  assert.ok(goals && goals.y + goals.height <= variant.viewportSize().height, "цели и рекомендуемая цена в кадре");
  await screenshot(variant, "02-obratnyy-raschet.png");
  await variant.close();
  // Задержка справочника при открытии следующего расчёта: ввод сразу после смены URL
  // должен попасть в новый черновик, даже если сеть медленная.
  await mobile.route("**/api/finance/context", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 450));
    await route.continue();
  }, { times: 1 });
  await mobile.getByRole("button", { name: "Удалить расчёт", exact: true }).click();
  await mobile.getByRole("dialog").getByRole("button", { name: "Удалить расчёт", exact: true }).click();
  await mobile.waitForURL((value) => !value.searchParams.has("draft"));

  await mobile.getByLabel("Название", { exact: true }).fill("Черновик без цены");
  assert.equal(await mobile.getByRole("button", { name: "Сохранить расчёт", exact: true }).isDisabled(), true);
  await mobile.getByRole("button", { name: "Сохранить черновик", exact: true }).click();
  await mobile.waitForURL(/\?draft=/u);
  assert.equal(await mobile.getByLabel("Название", { exact: true }).inputValue(), "Черновик без цены");
  await mobile.getByRole("button", { name: "Очистить калькулятор", exact: true }).click();
  const clear = mobile.getByRole("dialog");
  await clear.getByRole("button", { name: "Отмена", exact: true }).click();
  assert.equal(await mobile.getByLabel("Название", { exact: true }).inputValue(), "Черновик без цены");
  await mobile.getByRole("button", { name: "Очистить калькулятор", exact: true }).click();
  await clear.getByRole("button", { name: "Очистить", exact: true }).click();
  assert.equal(await mobile.getByLabel("Название", { exact: true }).inputValue(), "");

  const staffPage = await pageFor(manager.cookie, { width: 390, height: 844 }, true);
  await staffPage.goto(page.url());
  await visible(staffPage.getByText("Финансовый калькулятор доступен администратору агентства."));
  await request("GET", `/api/finance/drafts/${new URL(page.url()).searchParams.get("draft")}`, manager.cookie, undefined, 403);
  await request("GET", "/api/finance/context", first.cookie, undefined, 403);

  const audit = await pageFor(owner, { width: 1440, height: 1000 });
  await audit.goto(new URL("/studio/finance", base).href);
  await audit.getByLabel("Название", { exact: true }).fill("Проверка количества и комиссии");
  await audit.getByLabel("Длительность мероприятия, мин", { exact: true }).fill("120");
  const auditTeam = audit.getByRole("region", { name: "Состав команды" });
  const auditPay = audit.getByRole("region", { name: "Вознаграждения сотрудников" });
  await auditTeam.getByLabel("Участник команды").selectOption(first.uid);
  await request("PUT", `/api/staff/profiles/${first.uid}`, owner, { ...profile, revision: 2, tariff: { kind: "hour", kopecks: 600_000 } });
  await auditTeam.getByRole("button", { name: "Добавить сотрудника", exact: true }).click();
  await visible(auditPay.getByText("12 000,00 ₽", { exact: true }));
  await metric(page, "Ведущие", "15000,00₽");

  const auditSales = audit.getByRole("region", { name: "Пакеты и услуги" });
  await auditSales.locator("summary").filter({ hasText: "Добавить из калькулятора сайта" }).click();
  await auditSales.getByLabel("Тип позиции с сайта").selectOption("bundle");
  await auditSales.getByLabel("Позиция с сайта").selectOption("kids");
  await auditSales.getByLabel("Количество участников пакета").fill("11");
  await auditSales.getByRole("button", { name: "Добавить по ценам сайта" }).click();
  const kids = auditSales.locator(".finance-line").first();
  await visible(kids.getByText("Цена сайта Не рассчитано · Цена определяется индивидуально", { exact: true }));
  assert.equal(await kids.getByLabel("Длительность услуги, мин").inputValue(), "");
  await kids.getByRole("button", { name: "Убрать услугу День рождения ребёнка" }).click();
  await auditSales.getByLabel("Количество участников пакета").fill("10");
  await auditSales.getByRole("button", { name: "Добавить по ценам сайта" }).click();
  await visible(kids.getByText(/Цена сайта 10\s900,00\s₽/u));
  assert.equal(await kids.getByLabel("Длительность услуги, мин").inputValue(), "90");
  const saveReady = audit.getByRole("button", { name: "Сохранить расчёт", exact: true });
  assert.equal(await saveReady.isEnabled(), true);
  await kids.getByLabel("Количество услуг", { exact: true }).fill("");
  assert.equal(await saveReady.isDisabled(), true);
  await kids.getByLabel("Количество услуг", { exact: true }).fill("0");
  assert.equal(await saveReady.isEnabled(), true);
  await kids.getByLabel("Количество услуг", { exact: true }).fill("1");

  await auditSales.getByRole("button", { name: "Добавить услугу вручную" }).click();
  const separate = auditSales.locator(".finance-line").last();
  await separate.getByLabel("Название услуги").fill("Дополнительная программа");
  await separate.getByLabel("Согласованная цена единицы, ₽").fill("1000");
  await auditTeam.getByRole("button", { name: "Добавить внешнего специалиста" }).click();
  const commission = auditPay.locator(".finance-line").last();
  await commission.getByLabel("Имя специалиста").fill("Комиссия теста");
  await commission.getByLabel("Способ оплаты").selectOption("percent");
  await commission.getByLabel("Комиссия, %", { exact: true }).fill("10");
  await commission.getByLabel("База комиссии").selectOption("lines");
  await commission.getByRole("checkbox", { name: "День рождения ребёнка", exact: true }).check();
  await commission.getByRole("checkbox", { name: "Дополнительная программа", exact: true }).check();
  await metric(audit, "Остальные специалисты", "1190,00₽");
  await separate.getByRole("button", { name: "Убрать услугу Дополнительная программа" }).click();
  const removeLine = audit.getByRole("dialog");
  await removeLine.getByRole("button", { name: "Убрать услугу", exact: true }).click();
  await metric(audit, "Остальные специалисты", "1090,00₽");
  assert.equal(await saveReady.isEnabled(), true);
  await audit.close();

  if (process.env.FINANCE_PUBLIC_CALC_URL) {
    const publicUrl = new URL(process.env.FINANCE_PUBLIC_CALC_URL);
    assert.equal(publicUrl.hostname, "127.0.0.1");
    assert.match(publicUrl.protocol, /^https?:$/u);
    const publicContext = await browser.newContext({ locale: "ru-RU" });
    await publicContext.route(/^https?:\/\//, (route) => new URL(route.request().url()).origin === publicUrl.origin ? route.continue() : route.abort());
    const publicPage = await publicContext.newPage();
    await publicPage.goto(publicUrl.href);
    await publicPage.locator("#pkgs .opt__title").filter({ hasText: /^Квиз$/ }).click();
    await publicPage.locator("#tiers .opt__title").filter({ hasText: /^до 25$/ }).click();
    const weekday = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 3, 7));
    weekday.setUTCDate(weekday.getUTCDate() + (8 - weekday.getUTCDay()) % 7);
    await publicPage.locator("#date").fill(weekday.toISOString().slice(0, 10));
    await publicPage.waitForFunction(() => document.getElementById("result")?.textContent?.replace(/\s+/gu, " ").includes("24 900"));
    await publicContext.close();
  }
  console.log("Браузерная приёмка прошла: ставки из открытой формы, детский пакет, пустое количество, пересчёт комиссии, выплаты, история и права доступа.");
} finally {
  await browser.close();
}
