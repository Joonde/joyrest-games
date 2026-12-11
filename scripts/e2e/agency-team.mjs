// Браузерная приёмка команды агентства. Запускать только на локальном HTTPS с новой тестовой базой.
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
  const res = await fetch(new URL(path, base), {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), "X-JoyRest": "1", Origin: base.origin, Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.equal(res.status, status, `${method} ${path}`);
  return res;
}

async function login(email, password) {
  const res = await request("POST", "/api/auth/login", "", { email, password });
  const cookie = res.headers.getSetCookie().find((line) => line.startsWith("__Host-jr_s="));
  assert.ok(cookie);
  return cookie.split(";")[0];
}

const owner = await login(ownerEmail, ownerPassword);
const suffix = randomUUID().slice(0, 8);
async function create(name, profession) {
  const email = `agency-${profession}-${suffix}@example.com`;
  const { account, temporaryPassword } = await (await request("POST", "/api/users", owner, { email, name, profession })).json();
  const cookie = await login(email, temporaryPassword);
  await request("POST", "/api/auth/password", cookie, { currentPassword: temporaryPassword, newPassword: temporaryPassword });
  return { uid: account.uid, cookie, email, password: temporaryPassword };
}

const name = `Ведущий проверки ${suffix}`;
const host = await create(name, "host");
const sales = await create(`Менеджер проверки ${suffix}`, "sales");
await request("POST", `/api/users/${sales.uid}/access`, owner, { role: "sales" });
await request("GET", "/api/staff/profiles", sales.cookie, undefined, 403);
await request("GET", "/api/calendar/team/status", host.cookie, undefined, 403);

const chromiumPath = process.env.AGENCY_QA_CHROMIUM;
const browser = await chromium.launch(chromiumPath ? {
  executablePath: chromiumPath, ignoreDefaultArgs: ["--headless=old"], args: ["--no-sandbox", "--no-zygote", "--disable-dev-shm-usage"],
} : {});

async function pageFor(cookie, viewport, isMobile = false) {
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, locale: "ru-RU", ignoreHTTPSErrors: true });
  await context.route(/^https?:\/\//, (route) => new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort());
  await context.addCookies([{ name: "__Host-jr_s", value: cookie.split("=")[1], url: base.origin, secure: true, httpOnly: true }]);
  return context.newPage();
}

async function noOverflow(page) {
  const sizes = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  assert.equal(sizes[0], sizes[1], "горизонтальная прокрутка страницы");
}

async function visible(locator, timeout = 20_000) {
  await locator.waitFor({ state: "visible", timeout });
}

// Проверяем положение каждого элемента внутри карточки и возможность нажать в его центр.
async function reachable(container, locator) {
  for (const control of await locator.all()) {
    if (!(await control.isVisible())) continue;
    await control.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
    const item = await control.boundingBox();
    const parent = await container.boundingBox();
    assert.ok(item && parent && item.x >= parent.x - 1 && item.x + item.width <= parent.x + parent.width + 1,
      `Элемент выходит за границы: ${await control.evaluate((el) => el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 100))}`);
    await control.click({ trial: true, timeout: 3500 });
  }
}

try {
  const adminPage = await pageFor(owner, { width: 1366, height: 900 });
  const salesPage = await pageFor(sales.cookie, { width: 390, height: 844 }, true);
  const staffPage = await pageFor(host.cookie, { width: 390, height: 844 }, true);
  await adminPage.goto(new URL("/studio/team?tab=manage", base).href);
  const card = adminPage.getByRole("list", { name: "Текущий состав" }).locator(":scope > li").filter({ hasText: name });
  await visible(card.getByText("Тариф не установлен"));
  const editor = card.locator("details");
  await editor.locator("summary").click();
  await editor.getByLabel("Опыт работы").selectOption("oneToThree");
  await editor.getByLabel("Личный транспорт").selectOption("yes");
  await editor.getByRole("button", { name: "Интерактивный", exact: true }).click();
  await editor.getByLabel("Внутреннее описание").fill("Кадровое примечание для проверки");
  await editor.getByLabel("Внутренний тариф").selectOption("mixed");
  await editor.getByLabel("Сумма, ₽").fill("1500,50");
  await editor.getByLabel("Процент от заказа", { exact: true }).fill("7,25");
  await editor.getByRole("button", { name: "Сохранить карточку" }).click();
  await visible(editor.getByText("Карточка сохранена."));
  await adminPage.reload();
  await visible(card.getByText(/1\s500,5\s₽\s\+\s7,25%/u));
  await editor.locator("summary").click();
  assert.equal(await editor.getByLabel("Личный транспорт").inputValue(), "yes");
  assert.equal(await editor.getByRole("button", { name: "Интерактивный", exact: true }).getAttribute("aria-pressed"), "true");
  await noOverflow(adminPage);

  const actions = card.getByRole("button", { name: `Действия: ${name}` });
  const staffDialog = adminPage.getByRole("dialog");
  for (const width of [320, 390, 720, 900, 1024, 1366]) {
    await adminPage.setViewportSize({ width, height: width < 400 ? 568 : 900 });
    await noOverflow(adminPage);
    await reachable(card, editor.locator("select, input, textarea, button"));
    await actions.click();
    await reachable(card, card.getByRole("menuitem"));
    await noOverflow(adminPage);
    await adminPage.keyboard.press("Escape");
    assert.equal(await actions.getAttribute("aria-expanded"), "false");
  }
  await adminPage.setViewportSize({ width: 320, height: 568 });
  for (const label of ["Профессия", "Роль доступа", "Квалификация и стаж", "Баллы", "Новый временный пароль"]) {
    await actions.click();
    await card.getByRole("menuitem", { name: label, exact: true }).click();
    await visible(staffDialog);
    assert.ok(await staffDialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), label);
    await reachable(staffDialog, staffDialog.locator("button:enabled, select, input:enabled, textarea"));
    await adminPage.keyboard.press("Escape");
    await staffDialog.waitFor({ state: "hidden" });
    assert.ok(await actions.evaluate((el) => document.activeElement === el));
  }
  await adminPage.setViewportSize({ width: 1366, height: 900 });

  await staffPage.goto(new URL("/studio/team?tab=team", base).href);
  await visible(staffPage.getByRole("heading", { name, exact: true }));
  assert.equal(await staffPage.getByText("Кадровое примечание для проверки").count(), 0);
  assert.equal(await staffPage.getByRole("complementary", { name: "Доступность команды" }).count(), 0);

  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  const slot = { day, start: 0, end: 1440 };
  await request("POST", "/api/calendar", host.cookie, { id: `available-${suffix}`, ...slot, kind: "free" });
  await salesPage.goto(new URL("/studio/calendar", base).href);
  const panel = salesPage.getByRole("complementary", { name: "Доступность команды" });
  await panel.locator("summary").first().click();
  const entry = panel.getByRole("link", { name: new RegExp(name, "u") });
  const ownerEntry = adminPage.getByRole("complementary", { name: "Доступность команды" }).getByRole("link", { name: new RegExp(name, "u") });
  await visible(entry.getByText("Свободен", { exact: true }));
  await visible(ownerEntry.getByText("Свободен", { exact: true }));

  const eventId = `agency-event-${suffix}`;
  const event = { id: eventId, hostId: host.uid, ...slot, title: "Проверка календаря", clientName: "Закрытый тестовый клиент", place: "Площадка" };
  const saved = await (await request("POST", "/api/events", owner, event)).json();
  await visible(entry.getByText("Зарезервировано сейчас", { exact: true }));
  await visible(ownerEntry.getByText("Зарезервировано сейчас", { exact: true }));
  await request("POST", "/api/events/" + eventId + "/accept", host.cookie, { rev: saved.acceptRev });
  await request("POST", "/api/calendar", host.cookie, { id: `busy-${suffix}`, ...slot, kind: "busy" });
  await visible(entry.getByText(/Конфликт расписания/u));
  await visible(ownerEntry.getByText(/Конфликт расписания/u));
  assert.match(await entry.innerText(), /На мероприятии/u);
  assert.equal(await panel.getByText(event.clientName).count(), 0);
  await noOverflow(salesPage);
  await request("POST", "/api/events/" + eventId + "/cancel", owner, {});
  await visible(entry.getByText("Недоступен", { exact: true }));
  await visible(ownerEntry.getByText("Недоступен", { exact: true }));
  await entry.click();
  await visible(salesPage.getByRole("heading", { name, exact: true }));
  await salesPage.waitForFunction((id) => document.activeElement?.id === `team-member-${id}`, host.uid);

  const secondName = `Новый участник ${suffix}`;
  const second = await create(secondName, "dj");
  await adminPage.reload();
  await adminPage.getByRole("group", { name: "Кого показать" }).getByRole("button", { name: "Другие профессии" }).click();
  const otherCard = adminPage.getByRole("list", { name: "Текущий состав" }).locator(":scope > li").filter({ hasText: secondName });
  await otherCard.getByRole("button", { name: `Действия: ${secondName}` }).click();
  await otherCard.getByRole("menuitem", { name: "Профессия", exact: true }).click();
  const selectedProfession = staffDialog.getByRole("button", { name: "Диджей", exact: true });
  await visible(selectedProfession);
  assert.equal(await selectedProfession.getAttribute("aria-pressed"), "true");
  await staffDialog.getByRole("button", { name: "Отмена", exact: true }).click();
  await adminPage.getByRole("group", { name: "Кого показать" }).getByRole("button", { name: "Ведущие" }).click();
  const rosterPanel = salesPage.getByRole("complementary", { name: "Доступность команды" });
  if ((await rosterPanel.locator("details").first().getAttribute("open")) === null) {
    await rosterPanel.locator("summary").first().click();
  }
  await rosterPanel.getByRole("link", { name: new RegExp(secondName, "u") }).click({ timeout: 25_000 });
  await visible(salesPage.getByRole("heading", { name: secondName, exact: true }));
  await salesPage.waitForFunction((id) => document.activeElement?.id === `team-member-${id}`, second.uid);

  await salesPage.goto(new URL("/studio/calendar", base).href);
  await visible(salesPage.getByRole("heading", { name: "Когда мероприятие" }));
  await panel.locator("summary").first().click();
  await visible(entry.getByText("Недоступен", { exact: true }));
  await request("POST", `/api/users/${sales.uid}/access`, owner, { role: null });
  await salesPage.evaluate(() => window.dispatchEvent(new Event("online")));
  await visible(panel.getByText("Доступ к календарю команды закрыт."));
  await visible(salesPage.getByText("Календарь команды недоступен для этой учётной записи."));
  assert.equal(await panel.getByRole("link").count(), 0);
  assert.equal(await salesPage.getByRole("heading", { name: "Когда мероприятие" }).count(), 0);

  const future = new Date(Date.parse(`${day}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  const futureId = `agency-future-${suffix}`;
  await request("POST", "/api/events", owner, { ...event, id: futureId, day: future, title: "Будущее назначение" });
  const remove = card.getByRole("button", { name: "Удалить из команды" });
  const confirmation = adminPage.getByRole("dialog");
  await remove.click();
  await visible(confirmation.getByText(`Вы действительно хотите удалить участника ${name} из команды?`));
  await visible(confirmation.getByRole("link", { name: "Будущее назначение" }));
  await confirmation.getByRole("button", { name: "Отмена", exact: true }).click();
  await request("GET", "/api/team", host.cookie);
  await remove.click();
  await confirmation.getByRole("button", { name: "Да, удалить" }).click();
  await card.waitFor({ state: "detached" });
  await ownerEntry.waitFor({ state: "detached", timeout: 3500 });
  await adminPage.reload();
  const archive = adminPage.locator("details.staff-archive");
  await visible(archive.locator(":scope > summary"));
  assert.equal(await card.count(), 0);
  assert.equal(await archive.getAttribute("open"), null);
  await archive.locator(":scope > summary").click();
  const oldCard = archive.locator(".people > li").filter({ hasText: name });
  await visible(oldCard.getByRole("button", { name: "Вернуть в команду" }));
  const roster = await (await request("GET", "/api/team", owner)).json();
  assert.ok(!roster.some((item) => item.uid === host.uid));
  const financePeople = await (await request("GET", "/api/finance/context", owner)).json();
  assert.ok(!financePeople.people.some((item) => item.uid === host.uid));
  await request("GET", "/api/team", host.cookie, undefined, 401);
  const archived = await (await request("GET", "/api/events?scope=cancelled", owner)).json();
  assert.equal(archived.events.find((item) => item.id === eventId)?.hostId, host.uid);
  const upcoming = await (await request("GET", `/api/events?scope=upcoming&hostId=${host.uid}`, owner)).json();
  assert.equal(upcoming.events.find((item) => item.id === futureId)?.hostId, host.uid);
  await visible(oldCard.getByText(/1\s500,5\s₽\s\+\s7,25%/u));
  await oldCard.getByRole("button", { name: "Вернуть в команду" }).click();
  await confirmation.getByRole("button", { name: "Вернуть в команду" }).click();
  await visible(card.getByRole("button", { name: "Удалить из команды" }));
  await visible(ownerEntry);
  await request("GET", "/api/team", host.cookie, undefined, 401);
  await request("GET", "/api/team", await login(host.email, host.password));
  await adminPage.goto(new URL("/studio/team?tab=team", base).href);
  await adminPage.setViewportSize({ width: 320, height: 568 });
  const publicCard = adminPage.locator(".team-card").filter({ has: adminPage.getByRole("heading", { name, exact: true }) });
  await publicCard.getByRole("button", { name: `Действия: ${name}` }).click();
  await reachable(publicCard, publicCard.getByRole("menuitem"));
  await publicCard.getByRole("menuitem", { name: "Удалить из команды" }).click();
  await confirmation.getByRole("button", { name: "Да, удалить" }).click();
  await publicCard.waitFor({ state: "detached" });
  await adminPage.reload();
  await visible(adminPage.locator(".team-card").first());
  assert.equal(await publicCard.count(), 0);
  console.log("Пройдены тариф, меню и окна на шести ширинах, удаление из двух вкладок, архив, восстановление, назначения и отзыв старой сессии.");
} finally {
  await browser.close();
}
