// Командное лобби, часть 1в (docs/TEAM_LOBBY_AND_COLLABORATION_TZ_2026-11-22.md, 20.4): 50 настоящих телефонов в
// браузере (каждый — своё устройство), пульт ведущего и экран зала. Приложение — в сборщике GitHub со своей базой
// (test и основная версия не трогаются), поэтому сценарии свободно создают и делят команды.
//
// «Сами»: вход 50 → 6 капитанов создают команды (дубль названия — отказ) → остальные вступают; полная команда;
// двое одновременно на последнее место; выход и повторный выбор; капитан вышел — капитанство следующему;
// «Не хочу быть капитаном» переживает перезагрузку; переименование капитаном; перезагрузка — та же команда;
// старт: гость без команды ждёт ведущего, опоздавший попадает в самую малочисленную команду.
// «Случайно»: вход 50 → «Ведущий скоро разделит…» на телефонах и экране; один исключён; деление 49 по 6 командам
// (разница не больше 1); исключённый — «Команды уже собраны»; 4 опоздавших → «Распределить оставшихся».
// Ширины 320 и 390 px без прокрутки вбок. Итог — report.json и снимки в E2E_SHOTS.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const BASE = (process.env.E2E_BASE ?? "https://127.0.0.1:8443").replace(/\/$/, "");
const localTls = new URL(BASE).origin === "https://127.0.0.1:8443";
const ADMIN_EMAIL = (process.env.E2E_ADMIN_EMAIL ?? "").trim();
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const HOST_EMAIL = "lobby-host@example.com";
const HOST_PASSWORD = "Lobby-Host-Check-2026!";
const PHONES = Number(process.env.LOBBY_PHONES ?? 50);
const PARALLEL = Number(process.env.LOBBY_PARALLEL ?? 10);
const SHOTS = process.env.E2E_SHOTS ?? "team-lobby-shots";
const DEMO = JSON.parse(readFileSync(process.env.LOBBY_DEMO ?? "demo.json", "utf8"));
const WAIT = 20_000;
const CHECK = process.env.LOBBY_CHECK ?? "full";
const MATRIX = CHECK === "matrix" && process.env.LOBBY_MATRIX ? JSON.parse(readFileSync(process.env.LOBBY_MATRIX, "utf8")) : [];
const createdSessions = new Set();

mkdirSync(SHOTS, { recursive: true });
const report = [];
const problems = [];
const say = (line) => {
  report.push(line);
  console.log(line);
};
const ok = (text) => say(`✅ ${text}`);
const bad = (text) => {
  problems.push(text);
  say(`❌ ${text}`);
};
const check = (cond, good, fail) => (cond ? ok(good) : bad(fail ?? good));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, cookie, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), "X-JoyRest": "1", Origin: BASE, Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, res };
}

async function login(email, password) {
  const { status, res } = await api("POST", "/api/auth/login", "", { email, password });
  if (status !== 200) return null;
  let token = "";
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    if (pair.startsWith("__Host-jr_s=")) token = pair.slice("__Host-jr_s=".length);
  }
  const cookie = `__Host-jr_s=${token}`;
  const me = await api("GET", "/api/auth/me", cookie);
  return { token, cookie, profile: me.data?.profile };
}

async function until(fn, ms = WAIT, label = "условие") {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      if (await fn()) return true;
    } catch (e) {
      last = e;
    }
    await sleep(300);
  }
  throw new Error(`не дождались: ${label}${last ? ` (${String(last.message ?? last).slice(0, 120)})` : ""}`);
}

/** Не больше `n` задач одновременно: 50 телефонов не жмут всё в одну миллисекунду, а сборщик не задыхается. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: "ru-RU" };
const NARROW = { ...PHONE, viewport: { width: 320, height: 640 } };
const LAPTOP = { viewport: { width: 1280, height: 800 }, locale: "ru-RU" };
let shotN = 0;
async function shot(page, name) {
  shotN += 1;
  await page.screenshot({ path: join(SHOTS, `${String(shotN).padStart(2, "0")}-${name}.png`), fullPage: true }).catch(() => undefined);
}

let browser;
const contexts = [];
async function newPage(who, device = PHONE, token = null) {
  const context = await browser.newContext({ ...device, ignoreHTTPSErrors: localTls });
  contexts.push(context);
  if (token) {
    await context.addCookies([{ name: "__Host-jr_s", value: token, url: BASE, secure: true, httpOnly: true, sameSite: "Lax" }]);
  }
  const page = await context.newPage();
  page.on("pageerror", (error) => bad(`${who}: ошибка на странице — ${String(error.message).slice(0, 160)}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/favicon|ERR_ABORTED|net::|status of 40[1349]/.test(msg.text())) bad(`${who}: ошибка в консоли — ${msg.text().slice(0, 160)}`);
  });
  return page;
}

async function noSideScroll(page, where) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(wide <= 1, `${where}: нет прокрутки вбок`, `${where}: страница шире экрана на ${wide}px`);
}

// ---------------------------------------------------------------- телефон

class Phone {
  constructor(name, page) {
    this.name = name;
    this.page = page;
    this.uid = "";
  }
  state() {
    return this.page.locator(".lob-phone__state").innerText({ timeout: 2000 }).catch(() => "");
  }
  async waitState(re, label, ms = WAIT) {
    await until(async () => re.test(await this.state()), ms, `${this.name}: ${label}`);
  }
  async join(code) {
    await this.page.goto(`${BASE}/play/${code}`);
    const input = this.page.locator('input[autocomplete="given-name"]');
    await input.waitFor({ timeout: WAIT });
    await input.fill(this.name);
    await this.page.getByRole("button", { name: "Играть" }).click();
    await this.page.locator(".lob-phone__state, .play-head__name").first().waitFor({ timeout: WAIT });
    // Устройство гостя: тот же запрос, которым телефон вошёл, отвечает его uid (уже вошедший остаётся собой).
    this.uid = await this.page.evaluate(
      async () => (await (await fetch("/api/auth/device", { method: "POST", headers: { "Content-Type": "application/json", "X-JoyRest": "1" }, body: "{}" })).json())?.uid ?? "",
    );
    if (!this.uid) throw new Error(`${this.name}: не узнали uid устройства`);
  }
  async createTeam(title) {
    await this.page.getByRole("button", { name: /Создать команду \(вы станете капитаном\)/ }).click();
    await this.page.getByLabel("Название команды").fill(title);
    await this.page.locator(".lob-phone__form button[type=submit]").click();
  }
  async joinTeam(title) {
    await this.page.locator(".lob-phone__team", { hasText: title }).getByRole("button", { name: "Присоединиться" }).click({ timeout: WAIT });
  }
  error() {
    return this.page.locator(".lob-phone > p.error").innerText({ timeout: 3000 }).catch(() => "");
  }
  ownTeam() {
    return this.page.locator("#own-team").innerText({ timeout: 2000 }).catch(() => "");
  }
}

async function phones(prefix, count, code, offset = 0) {
  const list = await pool(Array.from({ length: count }, (_, i) => i), PARALLEL, async (i) => {
    const name = `${prefix}${String(i + 1 + offset).padStart(2, "0")}`;
    const phone = new Phone(name, await newPage(name));
    await phone.join(code);
    return phone;
  });
  return list;
}

// ---------------------------------------------------------------- ведущий

async function createSession(host, title, formation, playMode = "teams", mechanic = "quiz", content = DEMO.content, program) {
  const id = `e2elobby${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const made = await api("POST", "/api/sessions", host.cookie, {
    id,
    gameTitle: title,
    mechanic,
    gameSnapshot: { title, mechanic, themeId: "joyrest", content },
    themeId: "joyrest",
    playMode,
    screenMode: "laptop",
    teamFormation: formation,
    ...(program ? { program } : {}),
  });
  if (made.status !== 200) throw new Error(`сессия не создана: ${made.status} ${JSON.stringify(made.data)}`);
  createdSessions.add(id);
  return { id, code: made.data.code };
}

const hostLobby = async (host, s) => (await api("GET", `/api/sessions/${s.id}/team-lobby`, host.cookie)).data;
async function openHall(host, s, tag) {
  const pult = await newPage(`пульт ${tag}`, LAPTOP, host.token);
  await pult.goto(`${BASE}/host/${s.code}`);
  const screen = await newPage(`экран ${tag}`, LAPTOP);
  const failed = [];
  screen.on("response", (response) => {
    const { pathname } = new URL(response.url());
    if (response.status() >= 400 && pathname.startsWith("/api/")) failed.push(`${response.status()} ${pathname}`);
  });
  await screen.goto(`${BASE}/screen/${s.code}`);
  try {
    await screen.locator(".lobby-joined__count").waitFor({ timeout: WAIT });
  } catch (cause) {
    await shot(screen, `экран-не-открылся-${tag}`);
    const title = await screen.locator("h1").first().textContent({ timeout: 1000 }).catch(() => null);
    throw new Error(`Экран зала не показал лобби. ${[title, ...failed].filter(Boolean).join(" · ")}`, { cause });
  }
  return { pult, screen };
}

async function startWithWaitingGuests(pult) {
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  await pult.getByRole("dialog").getByRole("button", { name: "Начать — подключатся позже" }).click({ timeout: WAIT });
}

// ---------------------------------------------------------------- «Сами»

async function selfScenario(host) {
  say("\n— «Сами»: 6 команд, до 9 человек —");
  const s = await createSession(host, "Лобби: сами", { mode: "self", teamCount: 6, maxMembers: 9 });
  const { pult, screen } = await openHall(host, s, "сами");
  const t0 = Date.now();
  const all = await phones("Сами", PHONES, s.code);
  ok(`${PHONES} телефонов вошли за ${((Date.now() - t0) / 1000).toFixed(1)} с`);
  const noTeam = await pool(all, PARALLEL, async (p) => /без команды/.test(await p.state()));
  check(noTeam.every(Boolean), "после входа все без команды — общее лобби, а не обязательный выбор", `без команды после входа: ${noTeam.filter(Boolean).length} из ${PHONES}`);
  await shot(all[0].page, "сами-телефон-после-входа");

  // Капитаны: 6 команд; второй капитан сперва пробует занятое название.
  const titles = ["Лисы", "Совы", "Ежи", "Волки", "Рыси", "Бобры"];
  const captains = all.slice(0, 6);
  await captains[0].createTeam(titles[0]);
  await captains[0].waitState(/капитан/, "стал капитаном");
  await captains[1].createTeam(titles[0]);
  await until(async () => /название уже есть/.test(await captains[1].error()), WAIT, "отказ дубля названия");
  ok("дубль названия команды — «Такое название уже есть»");
  await captains[1].page.getByRole("button", { name: "Отмена" }).click();
  await pool(captains.slice(1), 6, (p, i) => p.createTeam(titles[i + 1]));
  await pool(captains, 6, (p) => p.waitState(/капитан/, "стал капитаном"));
  ok("6 капитанов создали команды и видят «Вы капитан своей команды»");
  const seventh = all[6];
  await until(async () => (await seventh.page.locator(".lob-phone__team").count()) === 6, WAIT, "6 команд у остальных без обновления");
  const canCreate = await seventh.page.getByRole("button", { name: /Создать команду/ }).count();
  check(canCreate === 0, "лимит 6 команд: у остальных кнопки «Создать команду» нет", "после 6 команд «Создать команду» всё ещё видна");
  await shot(seventh.page, "сами-список-команд");

  // Лисы: заполнить до 9 (капитан + 8), затем двое одновременно на последнее место Сов.
  const rest = all.slice(6);
  const foxes = rest.slice(0, 8);
  await pool(foxes, PARALLEL, (p) => p.joinTeam(titles[0]));
  await pool(foxes, PARALLEL, (p) => p.waitState(/Вы в команде/, "в команде"));
  const others = rest.slice(8);
  await until(async () => /мест нет/.test(await others[0].page.locator(".lob-phone__team", { hasText: titles[0] }).innerText()), WAIT, "«мест нет» у полной команды");
  ok("полная команда (9 / 9) — «мест нет» без кнопки");

  const owls = others.slice(0, 7);
  await pool(owls, PARALLEL, (p) => p.joinTeam(titles[1]));
  await pool(owls, PARALLEL, (p) => p.waitState(/Вы в команде/, "в команде"));
  const [a, b] = others.slice(7, 9);
  await Promise.all([a.joinTeam(titles[1]), b.joinTeam(titles[1])]);
  await sleep(1500);
  const states = [await a.state(), await b.state()];
  const inTeam = states.filter((x) => /Вы в команде/.test(x)).length;
  const fullErr = /нет мест/.test(await a.error()) || /нет мест/.test(await b.error());
  check(inTeam === 1 && fullErr, "двое одновременно на последнее место: один вошёл, второй — «В этой команде уже нет мест»", `последнее место: вошли ${inTeam}, текст отказа ${fullErr ? "есть" : "нет"}`);
  const loser = /Вы в команде/.test(states[0]) ? b : a;

  // Остальные — по кругу в Ежи, Волки, Рыси, Бобры (по 9 мест — хватает).
  const remaining = [loser, ...others.slice(9)];
  await pool(remaining, PARALLEL, (p, i) => p.joinTeam(titles[2 + (i % 4)]));
  await pool(remaining, PARALLEL, (p) => p.waitState(/Вы в команде/, "в команде"));
  ok(`все ${PHONES} в командах`);
  await until(async () => (await screen.locator(".lobby-joined__count").innerText()) === "6", WAIT, "экран зала: 6 команд");
  const sub = await screen.locator(".lobby-joined__sub").innerText();
  check(new RegExp(`телефонов ${PHONES}`).test(sub), `экран зала: 6 команд · телефонов ${PHONES}`, `экран зала: «${sub}»`);
  await shot(screen, "сами-экран-зала");

  // Выход и повторный выбор.
  const mover = foxes[0];
  await mover.page.getByRole("button", { name: "Покинуть команду" }).click();
  await mover.waitState(/без команды/, "вышел из команды");
  await mover.joinTeam(titles[2]);
  await mover.waitState(/Вы в команде/, "в новой команде");
  check(/Ежи/.test(await mover.ownTeam()), "выход из команды и вход в другую", `после смены команды: «${await mover.ownTeam()}»`);

  // Капитан Волков выходит — капитаном становится следующий по времени входа.
  const wolvesCaptain = captains[3];
  const wolves = remaining.filter((_, i) => i % 4 === 1);
  await wolvesCaptain.page.getByRole("button", { name: "Покинуть команду" }).click();
  await wolvesCaptain.waitState(/без команды/, "капитан вышел");
  await until(async () => (await Promise.all(wolves.map((p) => p.state()))).some((x) => /капитан/.test(x)), WAIT, "новый капитан Волков");
  ok("капитан вышел — капитанство перешло другому члену команды");

  // «Не хочу быть капитаном» переживает перезагрузку; перезагрузка — та же команда.
  const shy = wolves[wolves.length - 1];
  await shy.page.getByLabel("Не хочу быть капитаном").check();
  await sleep(800);
  await shy.page.reload();
  await shy.waitState(/Вы в команде|капитан/, "после перезагрузки");
  check(await shy.page.getByLabel("Не хочу быть капитаном").isChecked(), "«Не хочу быть капитаном» сохранилась после перезагрузки", "галочка пропала после перезагрузки");
  check(/Волки/.test(await shy.ownTeam()), "перезагрузка — та же команда", `после перезагрузки: «${await shy.ownTeam()}»`);
  const hostView = await hostLobby(host, s);
  check(!JSON.stringify(hostView.teams ?? []).includes("noCaptain"), "общий список команд не раскрывает галочку", "галочка видна в общем списке команд");

  // Капитан переименовывает команду; остальные видят новое название.
  const cap = captains[4];
  await cap.page.getByRole("button", { name: "Изменить название или смайлик" }).click();
  await cap.page.getByLabel("Название команды").fill("Рыси-2");
  await cap.page.locator(".lob-phone__form button[type=submit]").click();
  await until(async () => /Рыси-2/.test(await seventh.page.locator(".lob-phone__teams").innerText()), WAIT, "новое название у других");
  ok("капитан переименовал команду — другие видят без обновления");

  // Узкий экран.
  const narrow = new Phone("Сами-узкий", await newPage("Сами-узкий", NARROW));
  await narrow.join(s.code);
  await narrow.waitState(/без команды/, "узкий телефон в лобби");
  await noSideScroll(narrow.page, "телефон 320 px, выбор команды");
  await shot(narrow.page, "сами-телефон-320");
  await noSideScroll(seventh.page, "телефон 390 px, своя команда");
  await shot(seventh.page, "сами-телефон-своя-команда");

  // Старт: бывший капитан Волков без команды → «Ожидаем ведущего»; опоздавший — в самую малочисленную команду.
  await startWithWaitingGuests(pult);
  await until(async () => /Ожидаем ведущего/.test(await wolvesCaptain.page.locator(".lob-phone").innerText()), WAIT, "без команды после старта");
  ok("после старта гость без команды видит «Ожидаем ведущего»");
  await until(async () => (await seventh.page.locator(".lob-phone").count()) === 0 && (await seventh.page.locator(".play-head").count()) > 0, WAIT, "у игроков — игра вместо лобби");
  ok("после старта у игроков в командах — экран игры вместо лобби");
  await shot(seventh.page, "сами-телефон-игра");
  const before = await hostLobby(host, s);
  const smallest = Math.min(...before.teams.map((t) => t.memberCount));
  const late = new Phone("Сами-поздний", await newPage("Сами-поздний"));
  await late.join(s.code);
  await until(async () => (await late.page.locator(".play-head .team-badge").count()) > 0, WAIT, "опоздавший в игре");
  const after = await hostLobby(host, s);
  const grown = after.teams.filter((t) => t.memberCount === (before.teams.find((x) => x.id === t.id)?.memberCount ?? -1) + 1);
  check(grown.length === 1 && grown[0].memberCount === smallest + 1, "опоздавший после старта попал в самую малочисленную команду", `опоздавший: выросли ${grown.map((t) => t.name).join(", ") || "никто"}`);
  await shot(late.page, "сами-опоздавший");
}

// ---------------------------------------------------------------- «Случайно»

async function randomScenario(host) {
  say("\n— «Случайно»: 6 команд, до 10 человек —");
  const s = await createSession(host, "Лобби: случайно", { mode: "randomTeams", teamCount: 6, maxMembers: 10 });
  const { pult, screen } = await openHall(host, s, "случайно");
  const all = await phones("Случ", PHONES, s.code);
  const waiting = await pool(all, PARALLEL, async (p) => /разделит всех на команды/.test(await p.page.locator(".lob-phone").innerText()));
  check(waiting.every(Boolean), `${PHONES} телефонов: «Ведущий скоро разделит всех на команды»`, `фраза ожидания у ${waiting.filter(Boolean).length} из ${PHONES}`);
  check((await all[0].page.getByRole("button", { name: /Готов/ }).count()) === 0, "кнопки «Готов» нет", "на телефоне есть кнопка «Готов»");
  await until(async () => (await screen.locator(".lobby-joined__count").innerText()) === String(PHONES), WAIT, `экран: ${PHONES} гостей`);
  check(/разделит всех на команды/.test(await screen.locator(".lobby-joined").innerText()), "экран зала до деления: число гостей и «Ведущий скоро разделит всех на команды»", "экран зала до деления без фразы");
  await shot(screen, "случайно-экран-до-деления");
  await shot(all[0].page, "случайно-телефон-до-деления");

  const excluded = all[PHONES - 1];
  await pult.getByRole("button", { name: `Показать всех (${PHONES})` }).click({ timeout: WAIT });
  const includeGuest = pult.getByRole("checkbox", { name: new RegExp(excluded.name) });
  await includeGuest.click({ timeout: WAIT });
  await until(async () => !(await includeGuest.isChecked()), WAIT, "пульт сохранил исключение гостя");
  await pult.getByRole("button", { name: new RegExp(`^Разделить ${PHONES - 1} гост.* на 6 команд$`) }).click({ timeout: WAIT });
  await until(async () => (await hostLobby(host, s)).formation?.distributed === true, WAIT, "распределение с пульта");
  const assigned = (await hostLobby(host, s)).teams.reduce((sum, team) => sum + team.memberCount, 0);
  check(assigned === PHONES - 1, `деление: ${PHONES - 1} распределены, исключённый пропущен`, `деление: распределено ${assigned}`);
  const split = await hostLobby(host, s);
  const sizes = split.teams.map((t) => t.memberCount);
  check(split.teams.length === 6 && Math.max(...sizes) - Math.min(...sizes) <= 1, `6 команд, размеры ${sizes.join(", ")} — разница не больше 1`, `команды после деления: ${sizes.join(", ")}`);

  const assignedPhones = all.slice(0, PHONES - 1);
  await pool(assignedPhones, PARALLEL, (p) => p.waitState(/Вы в команде|капитан/, "получил команду"));
  ok(`все ${PHONES - 1} телефонов узнали свою команду без обновления страницы`);
  const captainsSeen = (await pool(assignedPhones, PARALLEL, (p) => p.state())).filter((x) => /капитан/.test(x)).length;
  check(captainsSeen === 6, "ровно 6 телефонов видят «Вы капитан своей команды»", `капитанов на телефонах: ${captainsSeen}`);
  await until(async () => /Команды уже собраны/.test(await excluded.page.locator(".lob-phone").innerText()), WAIT, "исключённый видит итог");
  ok("исключённый гость: «Команды уже собраны. Вы пока без команды — ведущий добавит вас»");
  const leaveButtons = await assignedPhones[0].page.getByRole("button", { name: "Покинуть команду" }).count();
  check(leaveButtons === 0, "в «Случайно» кнопки «Покинуть команду» нет", "в «Случайно» есть «Покинуть команду»");
  await until(async () => (await screen.locator(".lobby-joined__count").innerText()) === "6", WAIT, "экран: 6 команд");
  ok("экран зала после деления: 6 команд целиком");
  await shot(screen, "случайно-экран-после-деления");
  await shot(assignedPhones[0].page, "случайно-телефон-после-деления");

  // 4 опоздавших до старта → «Распределить оставшихся» (исключённый остаётся исключённым).
  const late = await phones("Случ-поздний", 4, s.code);
  await pool(late, 4, async (p) => until(async () => /Команды уже собраны/.test(await p.page.locator(".lob-phone").innerText()), WAIT, `${p.name}: итог`));
  ok("4 опоздавших до старта: «Команды уже собраны»");
  await pult.getByRole("button", { name: "Распределить оставшихся (4)", exact: true }).click({ timeout: WAIT });
  await pool(late, 4, (p) => p.waitState(/Вы в команде|капитан/, "получил команду"));
  ok("«Распределить оставшихся» с пульта: 4 опоздавших в командах");
  check(/Команды уже собраны/.test(await excluded.page.locator(".lob-phone").innerText()), "исключённый по-прежнему ждёт", "исключённого распределили");
  const final = await hostLobby(host, s);
  const fs = final.teams.map((t) => t.memberCount);
  check(Math.max(...fs) - Math.min(...fs) <= 1, `после автодобора размеры ${fs.join(", ")}`, `после автодобора неровно: ${fs.join(", ")}`);

  await startWithWaitingGuests(pult);
  await until(async () => (await assignedPhones[0].page.locator(".play-head").count()) > 0, WAIT, "игра на телефоне");
  ok("старт: телефоны в командах перешли в игру");
}

async function compatibilityScenario(host) {
  say("\n— Запуск с телефона, прежнее лобби и одиночная игра —");
  const gameId = `e2elobbygame${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const made = await api("POST", "/api/games", host.cookie, {
    id: gameId, scope: "personal", ownerId: host.profile.uid, title: "Проверка лобби", mechanic: "quiz",
    themeId: "joyrest", playMode: "teams", content: DEMO.content,
  });
  if (made.status !== 200) throw new Error(`игра для запуска не создана: ${made.status}`);
  const pult = await newPage("запуск с телефона", PHONE, host.token);
  await pult.goto(`${BASE}/studio/launch/${gameId}`);
  const picker = pult.getByRole("group", { name: "Как собираем команды" });
  await picker.getByRole("radio", { name: /^Гости сами/ }).waitFor({ timeout: WAIT });
  await picker.getByRole("radio", { name: /^Случайно/ }).check();
  await noSideScroll(pult, "запуск командной игры, телефон 390 px");
  await pult.getByRole("radio", { name: /^Каждый сам за себя/ }).check();
  await picker.waitFor({ state: "hidden", timeout: WAIT });
  ok("режимы формирования есть у команд и скрыты в одиночной игре");

  const legacy = await createSession(host, "Прежнее лобби", { mode: "legacy" });
  const guest = await newPage("прежнее лобби");
  await guest.goto(`${BASE}/play/${legacy.code}`);
  await guest.locator('input[autocomplete="given-name"]').fill("Прежний гость");
  await guest.getByRole("radio", { name: /Новая команда/ }).check({ timeout: WAIT });
  await guest.getByLabel("Название команды").fill("Старая команда");
  await guest.getByRole("button", { name: "Играть", exact: true }).click();
  await guest.locator(".play-head").waitFor({ timeout: WAIT });
  await guest.locator(".lob-phone").waitFor({ state: "hidden", timeout: WAIT });
  ok("в прежнем лобби команда выбирается при входе");

  const solo = await createSession(host, "Одиночная игра", null, "solo");
  const player = new Phone("Одиночный гость", await newPage("одиночная игра"));
  await player.join(solo.code);
  await player.page.locator(".lob-phone").waitFor({ state: "hidden", timeout: WAIT });
  ok("одиночный гость входит по имени");
}

async function interactionScenario(host) {
  say("\n— Гонка и подсказка капитану —");
  const content = {
    ...DEMO.content,
    questions: [
      { id: "race", kind: "buzz", text: "Гонка команд", answers: ["Да"], timeLimit: 60, points: 100 },
      { id: "tip", kind: "open", text: "Назовите столицу России", answers: ["Москва"], timeLimit: 60, points: 100 },
    ],
  };
  const s = await createSession(host, "Проверка командных действий", { mode: "self", teamCount: 2, maxMembers: 3 }, "teams", "quiz", content);
  const { pult } = await openHall(host, s, "действия");
  const [captain, member] = await phones("Команда", 2, s.code);
  await captain.createTeam("Лисы");
  await captain.waitState(/капитан/, "капитан");
  await member.joinTeam("Лисы");
  await member.waitState(/Вы в команде/, "в команде");
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  const open = async (step, result) => {
    const response = await api("POST", `/api/sessions/${s.id}/apply`, host.cookie, {
      state: { phase: "playing", stage: "question", startedAt: "server", step, timeLimit: 60, answered: 0, result },
    });
    if (response.status !== 200) throw new Error(`Не открылся вопрос ${step}: ${response.status}`);
  };
  await open(0, { buzz: { order: [], out: [] } });
  await member.page.getByRole("button", { name: "Жми!", exact: true }).click({ timeout: WAIT });
  await pult.getByText(/Нажал\(а\) Команда02/).first().waitFor({ timeout: WAIT });
  await captain.page.getByText(/Нажал\(а\) Команда02/).waitFor({ timeout: WAIT });
  const race = await api("GET", `/api/sessions/${s.id}/answers/0`, host.cookie);
  check(race.data.length === 1 && race.data[0].uid === member.uid, "гонку нажал участник, в ответах ровно одна запись команды");
  await open(1, {});
  const suggestion = member.page.locator("form").filter({ has: member.page.getByRole("heading", { name: "Подсказка капитану" }) });
  await suggestion.getByLabel("Ответ").fill("Москва");
  await suggestion.getByRole("button", { name: "Предложить капитану" }).click();
  await suggestion.getByRole("button", { name: "Подсказка отправлена" }).waitFor({ timeout: WAIT });
  await pult.getByText("Предложили: 1 из 1").waitFor({ timeout: WAIT });
  const before = await api("GET", `/api/sessions/${s.id}/answers/1`, host.cookie);
  check(Array.isArray(before.data) && before.data.length === 0, "подсказка не стала окончательным ответом");
  await captain.page.getByRole("button", { name: "Москва · 1" }).click({ timeout: WAIT });
  const answer = captain.page.getByRole("textbox", { name: "Ваш ответ" });
  await until(async () => (await answer.inputValue({ timeout: 1000 })) === "Москва", WAIT, "текст подставлен капитану");
  ok("капитан выбрал анонимную подсказку, текст подставился в его поле");
  await shot(captain.page, "командная-подсказка");
}

async function lottoScenario(host) {
  const songs = Array.from({ length: 9 }, (_, index) => ({ id: `s${index + 1}`, title: `Песня ${index + 1}` }));
  const s = await createSession(host, "Командное лото", { mode: "self", teamCount: 2, maxMembers: 3 },
    "teams", "lotto", { songs, size: 3, rule: "full", hint: false, drum: "off" });
  const { pult } = await openHall(host, s, "лото");
  const [captain, member] = await phones("Лото", 2, s.code);
  await captain.createTeam("Лисы");
  await captain.waitState(/капитан/, "капитан лото");
  await member.joinTeam("Лисы");
  await member.waitState(/Вы в команде/, "участник команды");
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  const open = await api("POST", `/api/sessions/${s.id}/apply`, host.cookie, {
    state: { phase: "playing", stage: "question", startedAt: "server", step: 8, result: { call: 1 } },
  });
  if (open.status !== 200) throw new Error(`Последний шанс: ${open.status}`);
  const ticket = member.page.getByRole("group", { name: "Ваша карточка" });
  const cells = ticket.getByRole("button");
  await cells.nth(8).waitFor({ timeout: WAIT });
  for (let i = 0; i < 9; i++) await cells.nth(i).click();
  const claim = member.page.getByRole("button", { name: "Лото!", exact: true });
  await until(async () => claim.isEnabled(), WAIT, "кнопка заявки включилась");
  // Готовая кнопка пульсирует, поэтому обычный click в Playwright ждёт неподвижности.
  await claim.tap({ timeout: WAIT, force: true });
  await until(async () => {
    const result = await api("GET", `/api/sessions/${s.id}/answers/8`, host.cookie);
    return Array.isArray(result.data) && result.data.length === 1 && result.data[0].uid === member.uid;
  }, WAIT, "одна честная заявка участника лото");
  ok("лото: участник отправил честную заявку, слот команды один");
}

async function finishCreated(host, id) {
  const response = await api("POST", `/api/sessions/${id}/phase`, host.cookie, { phase: "finished" });
  if (response.status !== 200) throw new Error(`Не закрылась тестовая сессия ${id}: ${response.status}`);
  createdSessions.delete(id);
}

async function matrixScenario(host) {
  if (!MATRIX.length) throw new Error("Не получен список механик");
  say("\n— Лобби игр на общей тестовой версии —");
  for (const game of MATRIX) {
    const modes = game.supports.teams ? ["self", "randomTeams"] : ["solo"];
    for (const mode of modes) {
      let s;
      try {
        const playMode = mode === "solo" ? "solo" : "teams";
        const formation = mode === "solo" ? null : { mode, teamCount: 1, maxMembers: 4 };
        const program = game.id === "evening" ? { title: "Проверка программы", blocks: ["Первый блок", "Второй блок"].map((title) => ({
          title, mechanic: "quiz", snapshot: { title, mechanic: "quiz", themeId: "joyrest", content: DEMO.content },
        })) } : undefined;
        s = await createSession(host, `Проверка лобби · ${game.title}`, formation, playMode, game.id, game.content, program);
        const pult = await newPage(`пульт ${game.id}`, PHONE, host.token);
        await pult.goto(`${BASE}/host/${s.code}`);
        await pult.getByRole("button", { name: /Начать игру|Начать вечер/ }).last().waitFor({ timeout: WAIT });
        const guest = await newPage(`гость ${game.id}`);
        await guest.goto(`${BASE}/play/${s.code}`);
        await guest.locator('input[autocomplete="given-name"]').fill("Проверочный гость");
        await guest.getByRole("button", { name: "Играть", exact: true }).click();
        if (formation) {
          await guest.locator(".lob-phone__state").waitFor({ timeout: WAIT });
          if (mode === "self") {
            const phone = new Phone("Проверочный гость", guest);
            await phone.createTeam("Команда проверки");
            await phone.waitState(/капитан/, "гость создал команду");
          } else {
            await pult.getByRole("button", { name: /^Разделить 1 гостя/ }).click({ timeout: WAIT });
            await guest.getByText("Вы капитан своей команды").waitFor({ timeout: WAIT });
          }
          const actual = await hostLobby(host, s);
          if (actual.formation.mode !== mode || actual.teams.length !== 1 || actual.teams[0].memberCount !== 1) throw new Error("неверный состав лобби");
        } else {
          await until(async () => {
            const reply = await api("GET", `/api/sessions/${s.id}/participants`, host.cookie);
            return Array.isArray(reply.data) && reply.data.some((p) => p.kind === "player");
          }, WAIT, "одиночный гость вошёл");
          if (await guest.locator(".lob-phone").count()) throw new Error("одиночный режим открыл командное лобби");
        }
        await pult.getByRole("button", { name: /Начать игру|Начать вечер/ }).last().click({ timeout: WAIT });
        await until(async () => {
          const reply = await api("GET", `/api/sessions/${s.id}`, host.cookie);
          return reply.data?.state?.phase === "playing";
        }, WAIT, "игра началась с пульта");
        ok(`${game.id} · ${mode}: вход гостя, пульт и старт`);
      } catch (error) {
        bad(`${game.id} · ${mode}: ${String(error.message ?? error).slice(0, 240)}`);
      } finally {
        if (s) await finishCreated(host, s.id);
        await Promise.all(contexts.splice(0).map((context) => context.close().catch(() => undefined)));
      }
    }
  }
}

async function rouletteTurnScenario(host) {
  const setup = await newPage("Шаблон рулетки", PHONE, host.token);
  await setup.goto(`${BASE}/studio/new?preview=roulette`);
  await setup.getByRole("heading", { name: /^(Шаблон для проверки|Готовый шаблон)$/ }).waitFor({ timeout: WAIT });
  await setup.getByLabel("Название", { exact: true }).fill("Рулетка · проверка " + randomUUID().slice(0, 8));
  await setup.getByRole("button", { name: "Создать игру", exact: true }).click();
  await setup.waitForURL(/\/studio\/games\/[^/?#]+$/, { timeout: WAIT });
  const gameId = new URL(setup.url()).pathname.split("/").at(-1);
  try {
    await setup.getByRole("button", { name: "Предпросмотр игры", exact: true }).waitFor({ timeout: WAIT });
    await setup.getByRole("heading", { name: "Конструктор рулетки", exact: true }).waitFor({ timeout: WAIT });
    await setup.getByRole("textbox", { name: "Описание игры", exact: true }).fill("Проверка общей студии");
    await setup.getByRole("tab", { name: "Колесо и эффекты", exact: true }).click({ timeout: WAIT });
    await setup.getByRole("combobox", { name: /^Вид колеса/ }).selectOption("neon");
    await setup.getByRole("combobox", { name: /^Указатель/ }).selectOption("key");
    const wheel = setup.getByRole("img", { name: "Колесо с темами", exact: true });
    check(await wheel.getAttribute("data-skin") === "neon" && await wheel.getAttribute("data-pointer") === "key",
      "на мобильной ширине предпросмотр показывает выбранный стиль и указатель");
    await until(async () => {
      const row = (await api("GET", `/api/games/${gameId}`, host.cookie)).data;
      return row?.content?.skin === "neon" && row.content.pointer === "key" && row.content.description === "Проверка общей студии";
    }, WAIT, "настройки конструктора сохранены общей студией");
    await setup.reload();
    check(await setup.getByRole("textbox", { name: /^Описание игры/ }).inputValue() === "Проверка общей студии",
      "настройки личного шаблона сохранились после перезагрузки");
    ok("прямая ссылка создала готовый шаблон на мобильной ширине");
  } finally {
    const removed = await api("DELETE", `/api/games/${gameId}`, host.cookie);
    check(removed.status === 200, "тестовый шаблон убран", "не удалось удалить тестовый шаблон");
  }
  const demo = DEMO.content ?? DEMO;
  const content = {
    ...demo,
    rounds: 2,
    spinSeconds: 2,
    themes: demo.themes.filter((theme) => theme.active).slice(0, 4).map((theme) => ({
      ...theme, tasks: theme.tasks.slice(0, 2).map((task) => ({
        ...task, kind: "task", active: true, adult: false, seconds: 30, points: 50,
      })),
    })),
  };
  const s = await createSession(host, "Рулетка — приёмка хода", { mode: "self", teamCount: 2, maxMembers: 3 }, "teams", "roulette", content);
  const { pult, screen } = await openHall(host, s, "рулетка");
  const [first, second, other] = await phones("Рулетка", 3, s.code);
  await first.createTeam("Искры");
  await first.waitState(/капитан/, "первый капитан");
  await second.joinTeam("Искры");
  await second.waitState(/Вы в команде/, "участник");
  await other.createTeam("Кометы");
  await other.waitState(/капитан/, "капитан Комет");
  await first.page.getByLabel("Не хочу быть капитаном").check();
  await pult.locator(".lob-warn").filter({ hasText: "Не хочу быть капитаном" }).waitFor({ timeout: WAIT });
  await pult.locator(".lob-team__toggle").filter({ hasText: "Искры" }).click({ timeout: WAIT });
  await pult.locator(".lob-team__members").getByRole("button", { name: /Рулетка02/ }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: /^Сделать капитаном/ }).click({ timeout: WAIT });
  await second.waitState(/Вы капитан/, "роль перешла");
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Открыть выбор тем" }).click({ timeout: WAIT });
  for (const [phone, offset] of [[second, 0], [other, 2]]) {
    const picks = phone.page.locator(".fr-pick input");
    await picks.nth(offset).check({ timeout: WAIT });
    await picks.nth(offset + 1).check({ timeout: WAIT });
    await phone.page.getByRole("button", { name: "Подтвердить", exact: true }).click({ timeout: WAIT });
  }
  await pult.getByRole("button", { name: "К колесу", exact: true }).click({ timeout: WAIT });
  await screen.getByRole("img", { name: "Колесо с темами" }).waitFor({ timeout: WAIT });
  check(await first.page.getByRole("button", { name: "Крутить", exact: true }).count() === 0, "участник без кнопки вращения");
  check(await other.page.getByRole("button", { name: "Крутить", exact: true }).count() === 0, "чужая команда без кнопки вращения");
  await second.page.getByRole("button", { name: "Крутить", exact: true }).click({ timeout: WAIT });
  await screen.getByText("Колесо крутится…", { exact: true }).waitFor({ timeout: WAIT });
  await screen.locator(".fr-task h2").waitFor({ timeout: WAIT });
  await shot(screen, "рулетка-экран-задания");
  await pult.getByRole("button", { name: "Старт", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Пауза", exact: true }).click({ timeout: WAIT });
  await screen.getByRole("timer", { name: "Пауза" }).waitFor({ timeout: WAIT });
  await pult.getByRole("button", { name: "Продолжить", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Засчитать", exact: true }).click({ timeout: WAIT });
  await screen.getByText("Засчитано", { exact: true }).waitFor({ timeout: WAIT });
  await pult.getByRole("button", { name: "Следующая команда", exact: true }).click({ timeout: WAIT });
  await other.page.getByRole("button", { name: "Крутить", exact: true }).waitFor({ timeout: WAIT });
  await pult.locator(".host-quiz").getByRole("button", { name: "Назад", exact: true }).click({ timeout: WAIT });
  await screen.getByText("Засчитано", { exact: true }).waitFor({ timeout: WAIT });
  await pult.locator(".host-quiz").getByRole("button", { name: "Назад", exact: true }).click({ timeout: WAIT });
  await screen.getByRole("timer", { name: "Время на задание" }).waitFor({ timeout: WAIT });
  await pult.getByRole("button", { name: "Засчитать", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Следующая команда", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Крутить за команду", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Старт", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Пропустить", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Следующая команда", exact: true }).click({ timeout: WAIT });
  await second.page.getByRole("button", { name: "Крутить", exact: true }).waitFor({ timeout: WAIT });
  const teams = (await hostLobby(host, s)).teams;
  // id привязки уникален во всей базе. Завершение сессии на общем test сохраняет её физические кнопки.
  const ownBinding = `${s.id}-flic-iskry`;
  const otherBinding = `${s.id}-flic-comety`;
  for (const [bindingId, name] of [[ownBinding, "Искры"], [otherBinding, "Кометы"]]) {
    const team = teams.find((item) => item.name.includes(name));
    if (!team) throw new Error("Пульт потерял команду " + name + ". Видны " + teams.map((item) => item.name).join(", "));
    const binding = await api("PUT", `/api/sessions/${s.id}/hardware-bindings/${bindingId}`, host.cookie, {
      source: "bluetooth", hardwareId: bindingId, participantId: team.id, alias: "Жёлтая",
    });
    if (binding.status !== 200 || binding.data?.id !== bindingId) throw new Error(`Не привязалась тестовая Flic: HTTP ${binding.status} (${binding.data?.error ?? binding.data?.result ?? "нет ответа"}).`);
  }
  const push = (bindingId, eventId) => api("POST", `/api/sessions/${s.id}/hardware-buzz`, host.cookie, { bindingId, eventId });
  check((await push(otherBinding, "event-other")).data?.result === "rejected", "сервер отклоняет Flic другой команды");
  check((await push(ownBinding, "event-own")).data?.result === "sent", "сервер принимает Flic текущей команды");
  await pult.getByText("Запуск с кнопки «Жёлтая»", { exact: true }).waitFor({ timeout: WAIT });
  await pult.getByRole("button", { name: "Старт", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Засчитать", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Следующая команда", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Крутить за команду", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Старт", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Пропустить", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Наградить", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("button", { name: "Открыть следующее место", exact: true }).waitFor({ timeout: WAIT });
  ok("смена капитана, колесо, отсчёт, двойное «Назад», два круга, Flic, ведущий и награждение");
}

async function rouletteStage3Scenario(host) {
  const cases = [
    { id: "choice", kind: "choice", options: ["Север", "Юг", "Восток"], correct: [0, 2], choiceMode: "all" },
    { id: "open", kind: "open", answers: ["Ёлка"] },
    { id: "order", kind: "order", options: ["Один", "Два", "Три"], partial: true },
    { id: "pictures", kind: "pictures", pictures: [{ answers: ["Сосна"] }, { answers: ["Лодка"] }] },
    { id: "number", kind: "number", numberAnswer: 10, scoring: "places" },
    { id: "speed", kind: "speed", options: ["Синий", "Зелёный"], correct: [0] },
    { id: "buzz", kind: "buzz", answers: ["Слово"] },
    { id: "dance", kind: "dance", rate: "captains" },
    { id: "karaoke", kind: "karaoke", rate: "captains" },
    { id: "battle", kind: "battle", points: 51, judge: "hall", opponent: "captain" },
  ];
  const demo = DEMO.content ?? DEMO;
  const content = { ...demo, themes: [{ id: "check", name: "Проверка", active: true,
    tasks: cases.map((task) => ({ title: "Задание " + task.id, text: "Ответьте", points: 100,
      seconds: 40, active: true, rarity: "common", ...task })) }] };
  const s = await createSession(host, "Рулетка — все ответы", { mode: "self", teamCount: 4, maxMembers: 3 }, "teams", "roulette", content);
  const { pult, screen } = await openHall(host, s, "этап-3");
  const [a, b, c, d, member] = await phones("Этап", 5, s.code);
  const names = ["Искры", "Кометы", "Орбита", "Север"];
  for (const [i, phone] of [a, b, c, d].entries()) {
    await phone.createTeam(names[i]);
    await phone.waitState(/Вы капитан/, "капитан");
  }
  await member.joinTeam("Орбита");
  await member.waitState(/Вы в команде/, "участник");
  const roster = (await hostLobby(host, s)).teams;
  const teams = names.map((name) => {
    const team = roster.find((item) => item.name.includes(name));
    if (!team) throw new Error(`Пульт потерял команду «${name}».`);
    return team.id;
  });
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  let step = 0;
  async function show(id, stage = "question") {
    step += 2;
    const state = { phase: "playing", step, stage, startedAt: stage === "question" ? "server" : null,
      timeLimit: stage === "question" ? 40 : null, answered: 0, revealed: false,
      result: { mode: "task", order: teams, turn: { n: step / 2, round: 1, team: teams[0] },
        spin: { id: "spin-" + step, themeId: "check", taskId: id, rarity: "common" } } };
    const made = await api("POST", `/api/sessions/${s.id}/apply`, host.cookie, { state });
    if (made.status !== 200) throw new Error("Не открылось задание " + id + ": " + made.status);
    await screen.getByRole("heading", { name: "Задание " + id, exact: true }).waitFor({ timeout: WAIT });
    await a.page.getByRole("heading", { name: "Задание " + id, exact: true }).waitFor({ timeout: WAIT });
  }
  const button = (phone, name) => phone.page.locator(".fr-reply").getByRole("button", { name, exact: true });
  const clickHost = (name) => pult.locator(".host-quiz").getByRole("button", { name, exact: true }).click({ timeout: WAIT });
  const received = (phone) => phone.page.getByText("Ответ принят", { exact: true }).waitFor({ timeout: WAIT });
  const score = () => api("GET", `/api/sessions/${s.id}`, host.cookie);
  async function assessed(name, expected) {
    await clickHost(name);
    await until(async () => {
      const row = (await score()).data;
      const result = row?.state?.result;
      return result?.mode === "judged" && Object.entries(expected).every(([i, points]) =>
        result.judged?.scores?.[teams[Number(i)]] === points);
    }, WAIT, "опубликованы ожидаемые очки");
  }

  await show("choice");
  check(await b.page.locator(".fr-reply").count() === 0, "форма одиночного задания только у капитана текущей команды");
  await a.page.getByRole("checkbox", { name: "Север", exact: true }).check({ timeout: WAIT });
  await a.page.getByRole("checkbox", { name: "Восток", exact: true }).check({ timeout: WAIT });
  await button(a, "Ответить").click();
  await received(a);
  await assessed("Показать ответ", { 0: 100 });
  await screen.getByText("Верный ответ: Север, Восток", { exact: true }).waitFor({ timeout: WAIT });

  await show("open");
  await a.page.locator(".fr-reply").getByRole("textbox").fill("Ёлочка");
  await button(a, "Ответить").click();
  await received(a);
  await assessed("Показать ответ", { 0: 0 });
  await clickHost("Засчитать этот ответ");
  await until(async () => (await score()).data?.state?.result?.judged?.scores?.[teams[0]] === 100, WAIT, "ручной зачёт текста");
  await screen.getByText("Засчитано", { exact: true }).waitFor({ timeout: WAIT });
  await clickHost("Назад");
  await until(async () => (await score()).data?.state?.stage === "question", WAIT, "возврат к ответам");
  await assessed("Показать ответ", { 0: 0 });

  await show("order");
  const sorted = a.page.locator(".fr-reply__order li");
  for (const [i, word] of ["Один", "Два", "Три"].entries()) {
    for (let move = 0; move < 3 && !(await sorted.nth(i).innerText()).includes(word); move++) {
      await a.page.getByRole("button", { name: "Выше: " + word, exact: true }).click();
    }
  }
  await button(a, "Ответить").click();
  await received(a);
  await assessed("Показать ответ", { 0: 100 });

  await show("pictures");
  await a.page.getByRole("textbox", { name: "Ответ к картинке 1" }).fill("сосна");
  await button(a, "Ответить").click();
  await received(a);
  await assessed("Показать ответ", { 0: 50 });

  await show("number");
  for (const [i, phone] of [a, b, c, d].entries()) {
    await phone.page.locator(".fr-reply").getByRole("textbox").fill(["9", "11", "12", "14"][i]);
    await button(phone, "Ответить").click(); await received(phone);
  }
  await assessed("Показать ответ", { 0: 100, 1: 100, 2: 30, 3: 0 });

  await show("speed");
  await button(a, "Синий").click(); await received(a);
  await button(b, "Зелёный").click(); await received(b);
  await assessed("Показать ответ", { 0: 100 });

  await show("buzz");
  await a.page.getByRole("button", { name: "Жми!", exact: true }).click({ timeout: WAIT });
  await a.page.getByText("Ваше слово", { exact: true }).waitFor({ timeout: WAIT });
  const bindingId = `${s.id}-flic-race`;
  const bound = await api("PUT", `/api/sessions/${s.id}/hardware-bindings/${bindingId}`, host.cookie, {
    source: "bluetooth", hardwareId: bindingId, participantId: teams[1], alias: "Голубая Flic",
  });
  if (bound.status !== 200 || bound.data?.id !== bindingId) throw new Error(`Flic в гонке не привязалась: HTTP ${bound.status}.`);
  const pressed = await api("POST", `/api/sessions/${s.id}/hardware-buzz`, host.cookie, { bindingId, eventId: "stage3-race-01" });
  check(pressed.data?.result === "sent", "сервер принял Flic в гонке", "Flic не попал в очередь");
  await clickHost("Неверно");
  await pult.getByText(/Отвечает.*Голубая Flic/).waitFor({ timeout: WAIT });
  await b.page.getByText("Ваше слово", { exact: true }).waitFor({ timeout: WAIT });
  await assessed("Верно", { 1: 100 });

  for (const id of ["dance", "karaoke"]) {
    await show(id);
    await b.page.getByRole("button", { name: "Оценка 5", exact: true }).click();
    await c.page.getByRole("button", { name: "Оценка 3", exact: true }).click();
    await received(b); await received(c);
    await assessed("Подвести оценки", { 0: 80 });
  }

  await show("battle", "ready");
  await clickHost("Капитан выбирает соперника");
  await a.page.locator(".fr-reply").getByRole("button", { name: /Кометы/ }).click({ timeout: WAIT });
  await clickHost("Старт");
  check(await b.page.locator(".fr-reply").count() === 0, "участники батла не голосуют за себя");
  await member.page.locator(".fr-reply").getByRole("button", { name: /Искры/ }).click({ timeout: WAIT });
  await d.page.locator(".fr-reply").getByRole("button", { name: /Кометы/ }).click({ timeout: WAIT });
  await received(member); await received(d);
  check(!(await score()).data?.state?.result?.battleTally, "текущие голоса не публикуются до закрытия");
  await clickHost("Подвести голосование");
  await assessed("Поровну", { 0: 25, 1: 25 });
  ok("в браузере работают шесть типов с автооценкой, очередь «Кто первый», оценки танца и караоке и личные голоса батла");
}

// ---------------------------------------------------------------- запуск

async function rouletteBonusScenario(host) {
  const demo = DEMO.content ?? DEMO;
  const task = { kind: "open", id: "answer", title: "Точное слово", text: "Напишите слово", answers: ["океан"],
    rarity: "common", active: true, points: 50, seconds: 40, clip: { confetti: true } };
  const makeTheme = (id, name, tasks = [task]) => ({ id, name, active: true, tasks });
  const content = { ...demo, rounds: 3, spinSeconds: 2, intro: false, refusePenalty: 20, themes: [
    makeTheme("choice", "Тема Искр"), makeTheme("other", "Тема Комет", [
      { ...task, kind: "task", id: "ordinary", title: "Задание со штрафом" },
    ]),
    makeTheme("bonus", "Бонусная тема", [
      { ...task, id: "theme-bonus", kind: "bonus", effect: "chooseTheme", title: "Подарок команды" },
    ]),
  ] };
  const s = await createSession(host, "Рулетка — бонусы команды", { mode: "self", teamCount: 2, maxMembers: 3 }, "teams", "roulette", content);
  const { pult, screen } = await openHall(host, s, "бонусы");
  const [captain, replacement, rival] = await phones("Бонус", 3, s.code);
  await captain.createTeam("Искры");
  await captain.waitState(/Вы капитан/, "капитан Искр");
  await replacement.joinTeam("Искры");
  await replacement.waitState(/Вы в команде/, "участник Искр");
  await rival.createTeam("Кометы");
  await rival.waitState(/Вы капитан/, "капитан Комет");
  const roster = (await hostLobby(host, s)).teams;
  const own = roster.find((item) => item.name.includes("Искры")).id;
  const other = roster.find((item) => item.name.includes("Кометы")).id;
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  const clickHost = (name) => pult.locator(".host-quiz").getByRole("button", { name, exact: true }).click({ timeout: WAIT });
  const phoneButton = (phone, name) => phone.page.locator(".fr-reply").getByRole("button", { name, exact: true });
  const read = async () => (await api("GET", `/api/sessions/${s.id}`, host.cookie)).data;
  const waitResult = (match, label) => until(async () => match((await read())?.state?.result), WAIT, label);
  const setState = async (step, stage, fields, addScore) => {
    const state = { phase: "playing", step, stage, startedAt: stage === "question" ? "server" : null,
      timeLimit: null, answered: 0, revealed: false, result: {
        order: [own, other], sectors: ["choice", "other", "bonus"],
        choices: { [own]: { themes: ["choice"], at: 1 }, [other]: { themes: ["other"], at: 1 } }, ...fields,
      } };
    const made = await api("POST", `/api/sessions/${s.id}/apply`, host.cookie, { state, addScore });
    if (made.status !== 200) throw new Error(`Проверочный ход не открылся: HTTP ${made.status}`);
  };
  const send = (phone, step, pid, value) => phone.page.evaluate(async ({ path, step, pid, value }) => {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-JoyRest": "1" },
      body: JSON.stringify({ step, pid, value }) });
    return (await res.json()).result;
  }, { path: `/api/sessions/${s.id}/answers`, step, pid, value });

  await setState(2, "ready", { mode: "task", turn: { n: 1, round: 1, team: own },
    spin: { id: "bonus-1", themeId: "bonus", taskId: "theme-bonus", rarity: "common" } });
  await clickHost("Старт");
  await clickHost("Засчитать");
  const oneTheme = (r) => r?.effects?.length === 1 && r.effects[0].kind === "chooseTheme" && r.effects[0].status === "active";
  await waitResult(oneTheme, "команда получила бонус выбора темы");
  await clickHost("Назад");
  await waitResult((r) => r?.mode === "task" && r.effects?.length === 0, "Назад убрал выданный бонус");
  await clickHost("Засчитать");
  await waitResult(oneTheme, "повторный зачёт выдал единственный бонус");
  const received = (await read()).state.result.effects;
  await setState(5, "question", { mode: "spin", turn: { n: 3, round: 2, team: own }, effects: received });
  const transfer = await api("POST", `/api/sessions/${s.id}/participants/${own}/captain`, host.cookie, { uid: replacement.uid });
  if (transfer.status !== 200) throw new Error(`Не удалось передать роль капитана: HTTP ${transfer.status}`);
  await phoneButton(replacement, "Тема Искр").waitFor({ timeout: WAIT });
  check(await phoneButton(replacement, "Тема Комет").count() === 0, "бонус выбора перешёл новому капитану и даёт только темы команды");
  check(await send(captain, 5, own, { spin: true, themeId: "choice" }) === "rejected", "старый капитан не может потратить бонус");
  check(await send(replacement, 5, own, { spin: true, themeId: "other" }) === "rejected", "сервер отклоняет чужую тему");
  for (const phone of [captain, replacement]) {
    await phone.page.evaluate(() => {
      window.spinVibrations = [];
      Object.defineProperty(navigator, "vibrate", { configurable: true, value: (ms) => window.spinVibrations.push(ms) });
    });
  }
  await phoneButton(replacement, "Тема Искр").click();
  await waitResult((r) => r?.spin?.themeId === "choice" && r.effects?.[0]?.status === "consumed", "колесо остановилось на выбранной теме");
  await screen.getByRole("heading", { name: "Точное слово", exact: true }).waitFor({ timeout: WAIT });
  check(await replacement.page.evaluate(() => window.spinVibrations.join(",")) === "45" &&
    await captain.page.evaluate(() => window.spinVibrations.length) === 0, "вибрация один раз и только у действующего капитана");

  await setState(8, "ready", { mode: "task", turn: { n: 4, round: 2, team: own },
    spin: { id: "risk-4", themeId: "choice", taskId: "answer", rarity: "common" },
    effects: [{ id: 2, kind: "doubleOrNothing", team: own, status: "active" },
      { id: 3, kind: "doubleNext", team: own, status: "active" }] }, { [own]: 30 });
  await clickHost("Предложить капитану риск");
  await phoneButton(replacement, "Рискнуть").waitFor({ timeout: WAIT });
  check(await send(captain, 8, own, { rouletteRisk: true }) === "rejected", "риск подтверждает только действующий капитан");
  check(await send(replacement, 8, own, "океан") === "rejected", "ответы закрыты во время выбора риска");
  await phoneButton(replacement, "Рискнуть").click();
  await waitResult((r) => r?.risk === true && !r.choosingRisk, "риск подтверждён телефоном");
  await clickHost("Старт");
  await replacement.page.locator(".fr-reply").getByRole("textbox").fill("море", { timeout: WAIT });
  await phoneButton(replacement, "Ответить").click({ timeout: WAIT });
  await replacement.page.getByText("Ответ принят", { exact: true }).waitFor({ timeout: WAIT });
  await clickHost("Показать ответ");
  await waitResult((r) => r?.judged?.scores?.[own] === -30, "списан фактический остаток, без ухода в минус");
  await clickHost("Назад");
  await waitResult((r) => r?.mode === "task" && r.risk === true && r.effects.every((effect) => effect.status === "active"), "Назад вернул бонусы");
  check((await read()).leaderboard[own].score === 30, "Назад вернул 30 очков");
  await clickHost("Показать ответ");
  await waitResult((r) => r?.judged?.scores?.[own] === -30, "повторный итог списал 30 один раз");
  await clickHost("Засчитать этот ответ");
  await waitResult((r) => r?.judged?.scores?.[own] === 200, "ручной зачёт посчитан с множителем ×4");
  check((await read()).leaderboard[own].score === 230, "ручной зачёт исправил счёт на разницу");
  await screen.locator(".confetti__piece").first().waitFor({ state: "attached", timeout: WAIT });
  await screen.emulateMedia({ reducedMotion: "reduce" });
  await screen.locator(".confetti__piece").first().waitFor({ state: "detached", timeout: WAIT });
  ok("зал показывает конфетти после зачёта без трека и выключает его при уменьшенном движении");
  await noSideScroll(replacement.page, "рулетка с бонусом на телефоне");

  await setState(10, "ready", { mode: "task", turn: { n: 5, round: 2, team: own },
    spin: { id: "pass-5", themeId: "other", taskId: "ordinary", rarity: "common" },
    effects: [{ id: 2, kind: "freePass", team: own, status: "active" }] });
  await clickHost("Старт");
  await clickHost("Пропустить");
  await waitResult((r) => r?.judged?.decision === "skipped" && r.effects[0]?.status === "consumed",
    "пропуск без штрафа потратил бонус");
  check((await read()).leaderboard[own].score === 230, "пропуск с бонусом сохранил очки");
  await clickHost("Назад");
  await waitResult((r) => r?.mode === "task" && r.effects[0]?.status === "active", "Назад вернул бонус пропуска");

  await setState(11, "question", { mode: "spin", turn: { n: 6, round: 2, team: other },
    effects: [{ id: 2, kind: "freePass", team: own, status: "active" },
      { id: 3, kind: "doubleNext", team: other, status: "active" }] });
  const removed = await api("DELETE", `/api/sessions/${s.id}/participants/${own}`, host.cookie);
  if (removed.status !== 200) throw new Error(`Не удалось убрать команду: HTTP ${removed.status}`);
  await waitResult((r) => r?.effects?.[0]?.status === "cancelled" && r.effects[1]?.status === "active",
    "при удалении отменяются бонусы только этой команды");
  const finished = await api("POST", `/api/sessions/${s.id}/phase`, host.cookie, { phase: "finished" });
  if (finished.status !== 200) throw new Error(`Не удалось завершить рулетку: HTTP ${finished.status}`);
  await waitResult((r) => r?.effects?.length === 2 && r.effects.every((effect) => effect.status === "cancelled"),
    "после завершения игры бонусы сгорают");
  ok("удаление команды и завершение игры отменяют её активные бонусы");
}

async function rouletteLoadScenario(host) {
  if (!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname)) {
    throw new Error("Проверка с 50 телефонами запускается на изолированном стенде.");
  }
  const task = { id: "check", kind: "choice", rarity: "common", title: "Задание рулетки", text: "Выберите «Рулетка — верно»",
    options: ["Рулетка — верно", "Рулетка — мимо"], correct: [0], active: true, seconds: 60, points: 25 };
  const rounds = 2;
  const roulette = { rounds, themesPerTeam: 1, spinSeconds: 2, intro: false,
    themes: ["Музыка", "Кино", "Праздник", "Танцы"].map((name, i) => ({
      id: "theme-" + i, name, active: true, tasks: [{ ...task, id: "check-" + i }],
    })) };
  const quiz = { questions: [{ id: "quiz-1", kind: "choice", text: "Вопрос квиза", options: ["Квиз — верно", "Квиз — мимо"],
    correct: 0, points: 100, timeLimit: 60 }], settings: { intro: false } };
  const title = "Рулетка — полная партия на 50 гостей";
  const blocks = [["Квиз", "quiz", quiz], ["Рулетка", "roulette", roulette]].map(([title, mechanic, content]) => ({
    title, mechanic, snapshot: { title, mechanic, themeId: "joyrest", content },
  }));
  const s = await createSession(host, title, { mode: "randomTeams", teamCount: 8, maxMembers: 7 }, "teams",
    "evening", {}, { title, blocks });
  const { pult, screen } = await openHall(host, s, "50 гостей");
  const started = Date.now();
  const joined = await phones("Гость", 49, s.code);
  const sessionUrl = `/api/sessions/${s.id}`;
  const read = async () => (await api("GET", sessionUrl, host.cookie)).data;
  const roster = async () => (await api("GET", sessionUrl + "/participants", host.cookie)).data;
  const waitSession = (match, label) => until(async () => match(await read()), WAIT, label);
  const clickHost = (name) => pult.getByRole("button", { name, exact: true }).click({ timeout: WAIT });
  const received = (p) => p.page.getByText("Ответ принят", { exact: true }).waitFor({ timeout: WAIT });

  await clickHost("Разделить 49 гостей на 8 команд");
  await pool(joined, 10, (p) => p.waitState(/Вы в команде|капитан/, "получил команду"));
  const openingRoster = await roster();
  const teams = openingRoster.filter((p) => p.kind === "team");
  const byUid = new Map(joined.map((p) => [p.uid, p]));
  const captains = new Map(teams.map((team) => [team.id, byUid.get(team.captainUid)]));
  const quizPoints = Object.fromEntries(teams.map((team, i) => [team.id, i % 2 === 0 ? 100 : 0]));
  if (teams.length !== 8 || [...captains.values()].some((p) => !p) ||
    openingRoster.filter((p) => p.kind === "player" && captains.has(p.teamId)).length !== 49) {
    throw new Error("49 гостей и капитаны должны распределиться по восьми командам.");
  }
  ok("49 гостей вошли по одному QR и распределились по восьми командам");

  await pult.getByRole("button", { name: /^Начать вечер/ }).last().click({ timeout: WAIT });
  await clickHost("Показать вопрос");
  await screen.getByText("Вопрос квиза", { exact: true }).waitFor({ timeout: WAIT });
  await pool([...captains], 4, async ([id, p]) => {
    await p.page.locator(".quiz-phone__option").filter({ hasText: quizPoints[id] ? "Квиз — верно" : "Квиз — мимо" })
      .click({ timeout: WAIT });
    await received(p);
  });
  const quizStep = (await read()).state.step;
  await until(async () => (await api("GET", sessionUrl + `/answers/${quizStep}`, host.cookie)).data?.length === teams.length,
    WAIT, "на сервере по одному ответу от каждой команды");
  await clickHost("Показать ответ");
  await waitSession((row) => row.state.stage === "reveal" &&
    teams.every(({ id }) => row.leaderboard[id].score === quizPoints[id]), "квиз подсчитал очки восьми команд");
  await pult.getByRole("button", { name: "Завершить блок досрочно", exact: true }).click({ timeout: WAIT });
  await pult.getByRole("dialog").getByRole("button", { name: "Завершить блок", exact: true }).click({ timeout: WAIT });
  await waitSession((row) => row.program?.at === "break" &&
    teams.every(({ id }) => row.program.totals[id] === quizPoints[id]), "квиз передал начисленные очки");
  await pult.getByRole("button", { name: /^Начать блок 2/ }).click({ timeout: WAIT });
  await waitSession((row) => row.mechanic === "roulette" && row.code === s.code && row.program?.index === 1,
    "рулетка открылась по тому же коду");
  const secondRoster = new Map((await roster()).map((p) => [p.id, p]));
  check(openingRoster.every((p) => secondRoster.get(p.id)?.teamId === p.teamId &&
    secondRoster.get(p.id)?.captainUid === p.captainUid), "после смены блока сохранились команды и капитаны");
  await pool(joined, 10, async (p) => {
    await p.page.getByText("Сейчас вы выберете темы для общего колеса.", { exact: true })
      .or(p.page.getByText("Капитан выберет темы для колеса.", { exact: true })).waitFor({ timeout: WAIT });
    if (new URL(p.page.url()).pathname !== `/play/${s.code}`) throw new Error("У игрока сменился QR.");
  });

  const [late] = await phones("Опоздал", 1, s.code);
  await waitSession((row) => row.program?.index === 1, "опоздавший открыл второй блок");
  await until(async () => captains.has((await roster()).find((p) => p.id === late.uid)?.teamId), WAIT,
    "опоздавший вошёл в существующую команду");
  joined.push(late);
  await clickHost("Открыть выбор тем");
  await pool([...captains.values()], 4, async (p, i) => {
    await p.page.locator(".fr-pick input").nth(i % 4).check({ timeout: WAIT });
    await p.page.getByRole("button", { name: "Подтвердить", exact: true }).click({ timeout: WAIT });
  });
  await clickHost("К колесу");
  await waitSession((row) => row.state.result?.mode === "spin", "колесо собрано");
  const first = (await read()).state.result.turn.team;
  const before = captains.get(first);
  const member = (await roster()).find((p) => p.kind === "player" && p.teamId === first && byUid.has(p.id) && p.id !== before.uid);
  if (!member) throw new Error("В первой команде нужен следующий капитан.");
  const transferred = await api("POST", sessionUrl + `/participants/${first}/captain`, host.cookie, { uid: member.id });
  if (transferred.status !== 200) throw new Error("Не удалось сменить капитана: HTTP " + transferred.status);
  const replacement = byUid.get(member.id);
  captains.set(first, replacement);
  await replacement.page.getByRole("button", { name: "Крутить", exact: true }).waitFor({ timeout: WAIT });
  await until(async () => (await before.page.getByRole("button", { name: "Крутить", exact: true }).count()) === 0,
    WAIT, "старый капитан потерял кнопку вращения");
  ok("опоздавший стал 50-м гостем, новый капитан унаследовал выбор тем своей команды");

  const scores = Object.fromEntries(teams.map(({ id }) => [id, 0]));
  for (let i = 0; i < rounds * teams.length; i++) {
    await waitSession((row) => row.state.result?.mode === "spin" && row.state.result.turn.n === i + 1, "очередь хода " + (i + 1));
    const { turn } = (await read()).state.result;
    const captain = captains.get(turn.team);
    await captain.page.getByRole("button", { name: "Крутить", exact: true }).click({ timeout: WAIT });
    await clickHost("Старт");
    await screen.getByRole("timer", { name: "Время на задание", exact: true }).waitFor({ timeout: WAIT });
    if (i === 0) {
      await pool(joined, 10, (p) => p.page.getByRole("heading", { name: task.title, exact: true }).waitFor({ timeout: WAIT }));
    }
    await captain.page.locator(".fr-reply").getByRole("button", { name: task.options[0], exact: true }).click({ timeout: WAIT });
    await received(captain);
    await clickHost("Показать ответ");
    scores[turn.team] += task.points;
    await waitSession((row) => row.state.result?.mode === "judged" &&
      teams.every(({ id }) => row.leaderboard[id].score === scores[id]), "счёт после хода " + (i + 1));
    await clickHost(i + 1 === rounds * teams.length ? "Наградить" : "Следующая команда");
  }
  check(Object.values(scores).every((score) => score === rounds * task.points), "две полные очереди, каждая команда сыграла по два хода");
  async function revealPlaces(finishLabel) {
    const next = pult.getByRole("button", { name: /^(Открыть|Показать) .*место$/ });
    const finish = pult.getByRole("button", { name: finishLabel, exact: true });
    for (let i = 0; i <= teams.length; i++) {
      await next.or(finish).first().waitFor({ timeout: WAIT });
      if (await finish.isVisible()) return;
      await next.click({ timeout: WAIT });
      await sleep(250);
    }
    throw new Error("На пульте не появилось завершение награждения.");
  }
  await revealPlaces("Завершить игру");
  await clickHost("Завершить игру");
  const dialog = pult.getByRole("dialog");
  await dialog.getByRole("button", { name: "Завершить блок", exact: true }).click({ timeout: WAIT });
  await waitSession((row) => row.program?.at === "final" && teams.every(({ id }) =>
    row.program.totals[id] === quizPoints[id] + scores[id] && row.leaderboard[id].score === quizPoints[id] + scores[id]),
    "итоги сложили очки квиза и рулетки");
  await screen.getByRole("heading", { name: "Итоги вечера", exact: true }).waitFor({ timeout: WAIT });
  const expectedTotals = [...Object.values(quizPoints)].map((points) => points + rounds * task.points).sort((a, b) => b - a);
  const hallTotals = await screen.locator(".ev-table__total").allTextContents();
  check(hallTotals.map(Number).join(",") === expectedTotals.join(","), "в зале видны все восемь итоговых сумм");
  await shot(screen, "рулетка-50-общий-счёт");
  await clickHost("Награждение вечера");
  await waitSession((row) => row.state.stage === "podium", "началось награждение вечера");
  await screen.locator(".podium").waitFor({ timeout: WAIT });
  await revealPlaces("Завершить вечер");
  await shot(screen, "рулетка-50-награждение");
  await noSideScroll(late.page, "телефон опоздавшего в финале");
  await clickHost("Завершить вечер");
  await dialog.getByRole("button", { name: "Завершить игру", exact: true }).click({ timeout: WAIT });
  await waitSession((row) => row.state.phase === "finished" && teams.every(({ id }) =>
    row.leaderboard[id].score === quizPoints[id] + scores[id]), "вечер завершён, итоговый счёт сохранён");
  ok("50 гостей прошли от QR до награждения за " + Math.round((Date.now() - started) / 1000) + " с на стенде");
}

async function randomCaptainsScenario(host) {
  const setup = await newPage("Запуск случайных капитанов", PHONE, host.token);
  const title = "Жеребьёвка капитанов";
  const gameId = "e2ecap" + randomUUID().replace(/-/g, "").slice(0, 12);
  const made = await api("POST", "/api/games", host.cookie, { id: gameId, title, ownerId: host.profile.uid,
    scope: "personal", mechanic: "quiz", playMode: "teams", themeId: "joyrest", content: DEMO.content });
  if (made.status !== 200) throw new Error("Не удалось создать игру для проверки: HTTP " + made.status);
  let s;
  try {
    await setup.goto(`${BASE}/studio/launch/${gameId}`);
    await setup.getByRole("radio", { name: /^Команды/ }).check({ timeout: WAIT });
    await setup.getByRole("radio", { name: /^Случайные капитаны/ }).check({ timeout: WAIT });
    for (const [label, touches] of [["Команд: меньше", 4], ["Мест в команде: меньше", 7]]) {
      for (let i = 0; i < touches; i++) await setup.getByRole("button", { name: label, exact: true }).click({ timeout: WAIT });
    }
    await setup.getByRole("button", { name: "Создать сессию", exact: true }).click({ timeout: WAIT });
    await setup.waitForURL(/\/host\/\d{6}/, { timeout: WAIT });
    const code = new URL(setup.url()).pathname.split("/").at(-1);
    const launched = await api("GET", `/api/sessions/by-code/${code}?host=${encodeURIComponent(host.profile.uid)}`, host.cookie);
    if (launched.status !== 200) throw new Error("Не удалось открыть сессию с пульта: HTTP " + launched.status);
    s = { id: launched.data.id, code };
    createdSessions.add(s.id);
    check(launched.data.teamFormation?.mode === "randomCaptains" && launched.data.teamFormation.teamCount === 2 &&
      launched.data.teamFormation.maxMembers === 3, "сессия запущена из студии со случайными капитанами");
    await setup.goto(`${BASE}/studio/guide#roulette`);
    await setup.getByText(/Очки и потраченные бонусы этого итога вернутся/).waitFor({ timeout: WAIT });
    await noSideScroll(setup, "инструкция ведущего по рулетке");
  } finally {
    await api("DELETE", `/api/games/${gameId}`, host.cookie);
  }
  const { pult, screen } = await openHall(host, s, "случайные капитаны");
  const [a, b, c, d, e] = await phones("Капитаны", 5, s.code);
  await screen.getByText("Ведущий скоро выберет капитанов", { exact: true }).waitFor({ timeout: WAIT });
  await c.page.getByRole("heading", { name: "Ведущий скоро выберет капитанов", exact: true }).waitFor({ timeout: WAIT });
  const url = `/api/sessions/${s.id}`;
  const crew = async () => (await api("GET", url + "/participants", host.cookie)).data;
  for (const phone of [c, d, e]) await phone.page.getByLabel("Не хочу быть капитаном").check();
  await until(async () => (await crew()).filter((p) => p.noCaptain).length === 3, WAIT, "на сервере учтено согласие");
  await pult.getByRole("button", { name: "Выбрать капитанов случайно", exact: true }).click({ timeout: WAIT });
  await Promise.all([a, b].map((p) => p.waitState(/Вы капитан/, "получил роль капитана")));
  const teams = (await crew()).filter((p) => p.kind === "team");
  check(teams.length === 2 && teams.every((p) => [a.uid, b.uid].includes(p.captainUid)),
    "жеребьёвка создала две команды с согласными капитанами");
  await c.page.getByRole("heading", { name: "Выберите команду", exact: true }).waitFor({ timeout: WAIT });
  check(await c.page.getByRole("button", { name: /^Создать команду/ }).count() === 0, "участники выбирают из готовых команд");
  await a.page.getByRole("button", { name: "Изменить название или смайлик", exact: true }).click();
  await a.page.getByLabel("Название команды").fill("Лисы");
  await a.page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await c.joinTeam("Лисы");
  await c.waitState(/Вы в команде/, "самостоятельно выбрал команду");
  await c.page.getByRole("button", { name: "Покинуть команду", exact: true }).click();
  await c.page.getByRole("heading", { name: "Выберите команду", exact: true }).waitFor({ timeout: WAIT });
  const [late] = await phones("Позже", 1, s.code);
  await late.joinTeam("Лисы");
  await late.waitState(/Вы в команде/, "выбрал команду после жеребьёвки");
  await shot(d.page, "случайные-капитаны-выбор-команды");
  await pult.getByRole("button", { name: "Распределить оставшихся (3)", exact: true }).click({ timeout: WAIT });
  await Promise.all([c, d, e].map((p) => p.waitState(/Вы в команде/, "автодобор дал место")));
  const finalCrew = await crew();
  check(teams.every((t) => finalCrew.filter((p) => p.teamId === t.id).length === 3), "автодобор заполнил команды в пределах лимита");
  await noSideScroll(late.page, "телефон в режиме случайных капитанов");
  await pult.getByRole("button", { name: "Начать игру", exact: true }).last().click({ timeout: WAIT });
  await until(async () => (await api("GET", url, host.cookie)).data?.state?.phase === "playing", WAIT, "игра стартовала");
  ok("пульт, зал и шесть телефонов прошли жеребьёвку, выбор команды и начало игры");
}

browser = await chromium.launch();
let fatal = null;
try {
  if (CHECK === "full" && (!Number.isInteger(PHONES) || PHONES < 26 || PHONES > 50)) throw new Error("Для обоих сценариев нужно от 26 до 50 телефонов.");
  let host;
  if (process.env.E2E_HOST_EMAIL) {
    host = await login(process.env.E2E_HOST_EMAIL, process.env.E2E_HOST_PASSWORD ?? "");
  } else {
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error("нет E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD");
    const admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
    if (!admin) throw new Error("владелец не вошёл");
    host = await login(HOST_EMAIL, HOST_PASSWORD);
    if (!host) {
      const made = await api("POST", "/api/users", admin.cookie, { email: HOST_EMAIL, name: "Ведущий Лобби" });
      if (made.status !== 200) throw new Error(`ведущий не заведён: ${made.status}`);
      const temp = await login(HOST_EMAIL, made.data.temporaryPassword);
      if (!temp) throw new Error("ведущий не вошёл с временным паролем");
      const changed = await api("POST", "/api/auth/password", temp.cookie, { currentPassword: made.data.temporaryPassword, newPassword: HOST_PASSWORD });
      if (changed.status !== 200) throw new Error(`смена пароля ведущего: ${changed.status}`);
      host = await login(HOST_EMAIL, HOST_PASSWORD);
    }
  }
  if (!host) throw new Error("ведущий не вошёл");
  const scenarios = CHECK === "roulette"
    ? [["Рулетка — полный ход команды", rouletteTurnScenario], ["Рулетка — ответы и начисление", rouletteStage3Scenario],
      ["Рулетка — бонусы команды", rouletteBonusScenario]]
    : CHECK === "roulette-load"
    ? [["Рулетка — полная партия на 50 гостей", rouletteLoadScenario]]
    : CHECK === "captains"
    ? [["Жеребьёвка капитанов", randomCaptainsScenario]]
    : CHECK === "matrix"
    ? [["Командные действия", interactionScenario], ["Лото", lottoScenario], ["Матрица механик", matrixScenario]]
    : CHECK === "interactions"
      ? [["Командные действия", interactionScenario], ["Лото", lottoScenario]]
      : [["«Сами»", selfScenario], ["«Случайно»", randomScenario], ["Жеребьёвка капитанов", randomCaptainsScenario], ["Совместимость", compatibilityScenario], ["Командные действия", interactionScenario], ["Лото", lottoScenario]];
  for (const [name, run] of scenarios) {
    try {
      await run(host);
    } catch (error) {
      bad(`${name}: сценарий прервался — ${String(error.message ?? error).slice(0, 300)}`);
    }
    // Освобождаем память сборщика между сценариями.
    await Promise.all(contexts.splice(0).map((c) => c.close().catch(() => undefined)));
    for (const id of createdSessions) {
      await finishCreated(host, id).catch((error) => bad(String(error.message ?? error)));
    }
  }
} catch (error) {
  fatal = String(error.message ?? error);
  bad(`проверка не запустилась: ${fatal}`);
} finally {
  await browser.close();
}

say(`\nИтог: ${problems.length === 0 ? "✅ всё прошло" : `❌ проблем: ${problems.length}`}`);
writeFileSync(join(SHOTS, "report.json"), JSON.stringify({ base: BASE, phones: CHECK === "roulette-load" ? 50 : CHECK === "captains" ? 6 : PHONES, at: new Date().toISOString(), ok: problems.length === 0, problems, report }, null, 2));
if (process.env.GITHUB_ACTIONS === "true") {
  const title = CHECK.startsWith("roulette") ? "Рулетка судьбы" : "Командное лобби";
  const scenario = CHECK === "roulette" ? "два круга, типы заданий и бонусы" : CHECK === "roulette-load" ? "50 телефонов от QR до награждения" : CHECK === "captains" ? "жеребьёвка капитанов" : CHECK === "full" ? `${PHONES} телефонов` : "действия и матрица";
  const text = [`${problems.length ? "❌" : "✅"} ${title} · ${scenario}`, ...problems.slice(0, 20).map((p) => `• ${p}`)].join("\n");
  console.log(`::${problems.length ? "error" : "notice"} title=${title}::${text.replace(/%/g, "%25").replace(/\n/g, "%0A")}`);
}
process.exit(problems.length ? 1 : 0);
