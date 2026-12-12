// Проверка на тестовой платформе. Только свои сессии, только синтетические участники.
// В отчёт идут этапы и суммы, без cookie, кодов подключения и данных ведущего.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = "https://test.games.joy-rest.ru";
const report = {
  version: process.env.TEST_BUILD,
  run: process.env.GITHUB_RUN_ID,
  done: [],
  stage: "version",
  ok: false,
};
let cookie = "";
const step = (s) => {
  report.stage = s;
  console.log(s);
};
const done = (s) => {
  report.done.push(s);
  console.log("OK", s);
};
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "ru-RU" };
const button = (p, name) => p.getByRole("button", { name, exact: true }).first();
const vectors = { Влево: [5, 8, 0], Вправо: [-5, 8, 0], "К себе": [0, 8, -5], "От себя": [0, 8, 5] };
let errors = 0;
async function api(path, body) {
  // Repeat only reads on transport errors. Never submit twice on a timeout.
  for (let i = 0; ; ++i) {
    try {
      return await request(path, body);
    } catch (e) {
      if (
        body !== undefined ||
        i >= 6 ||
        !(e.name === "TimeoutError" || e.name === "TypeError" || /^HTTP 50[234]/.test(e.message))
      )
        throw e;
      await new Promise((resolve) => setTimeout(resolve, 7000));
    }
  }
}
async function request(path, body) {
  const r = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal: AbortSignal.timeout(25000),
    headers: { "Content-Type": "application/json", "X-JoyRest": "1", Origin: base, Cookie: cookie },
    body: JSON.stringify(body),
  });
  assert.equal(r.ok, true, "HTTP " + r.status);
  if (path === "/api/auth/login") {
    cookie = r.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .find((s) => s.startsWith("__Host-jr_s="));
    assert.ok(cookie);
  }
  return r.json();
}
async function version() {
  const v = await api("/health");
  assert.ok(v.ok && v.database === "ok" && v.version === report.version);
}
async function freezeRound(host, tv, users, teams, path) {
  const [a, b, c] = users;
  const mode = teams ? "captains" : "solo";
  step("freeze " + mode + " setup");
  await tv.locator(".ice-screen").waitFor();
  const hero = teams ? "joy" : "iskra";
  const actor = tv.locator('.ice-hero[data-hero="' + hero + '"]');
  await actor.waitFor();
  await actor.evaluate(async (el) => {
    const img = new Image();
    img.src = getComputedStyle(el).backgroundImage.slice(5, -2);
    await img.decode();
    if (img.naturalWidth !== 2880 || img.naturalHeight !== 2160) throw Error("Character frames");
  });
  done("hero " + hero + " on screen");
  await a.locator(".ice-player").waitFor();
  await tv.locator(".ice-music").click();
  if (teams) {
    await c.getByText("Отвечает капитан", { exact: true }).first().waitFor();
    assert.equal(await button(c, "Включить датчик").count(), 0);
    for (const p of [a, b]) {
      await p.evaluate(() => {
        window.DeviceMotionEvent = class {};
        window.spin = 0;
        setInterval(() => {
          const e = new Event("devicemotion");
          e.accelerationIncludingGravity = { x: 0, y: 9.81, z: 0 };
          e.rotationRate = { alpha: window.spin, beta: 0, gamma: 0 };
          window.dispatchEvent(e);
        }, 20);
      });
      await button(p, "Включить датчик").click();
      await p.getByText("Датчик готов", { exact: true }).waitFor();
    }
  }
  await button(host, "Начать раунд").click();
  async function play(p, k) {
    for (let i = 0; i < 3; i++) {
      const slot = ".ice-player[data-slot='" + i + "']";
      await p.locator(slot + "[data-mode='move']").waitFor();
      if (teams)
        await p.evaluate(() => {
          window.spin = 85;
        });
      else await p.locator(".ice-tap").click();
      await p
        .locator(slot + "[data-mode='hold'], " + slot + "[data-mode='react']")
        .first()
        .waitFor();
      if (teams)
        await p.evaluate(
          (v) => {
            window.spin = v;
          },
          k && i === 1 ? 85 : 0,
        );
      if (k && i === 1 && !teams) {
        await p.locator(slot + "[data-mode='hold']").waitFor();
        await p.locator(".ice-tap").click();
      }
    }
    await p.getByText("Ответ принят", { exact: true }).first().waitFor();
  }
  step("freeze " + mode + " input");
  await Promise.all([play(a, 0), play(b, 1), tv.locator(".ice-screen[data-mode='hold']").first().waitFor()]);
  step("freeze " + mode + " score");
  await button(host, "Зачесть раунд").click();
  await tv.locator(".ice-results").waitFor();
  await a.locator(".ice-player h2").filter({ hasText: "+150" }).waitFor();
  await b.locator(".ice-player h2").filter({ hasText: "+100" }).waitFor();
  const s = await api(path);
  assert.deepEqual(
    Object.values(s.leaderboard)
      .map((x) => x.score)
      .sort((a, b) => a - b),
    [100, 150],
  );
  done("freeze " + mode + " F01 scores 100/150");
  await host.locator(".ice-host").getByRole("button", { name: "Награждение", exact: true }).click();
  await button(host, "Открыть следующее место").click();
  await host.waitForTimeout(1000);
  await button(host, "Открыть следующее место").click();
  await host.locator(".ice-host").getByRole("button", { name: "Завершить игру", exact: true }).waitFor();
  assert.equal((await api(path)).state.stage, "podium");
  done("freeze " + mode + " podium");
}
async function run(browser, playMode, mechanic = "memory") {
  await version();
  const teams = playMode === "teams",
    profile = teams ? "tilt" : "tap";
  const id = mechanic + randomBytes(8).toString("hex");
  const path = "/api/sessions/" + id;
  const content =
    mechanic === "freeze"
      ? { hero: teams ? "joy" : "iskra", rounds: 1, first: 0, profile: teams ? "sensor" : "tap", price: 150 }
      : { rounds: 3, price: 100, pace: 1300, seconds: 3, profile };
  const title = (mechanic === "freeze" ? "Проверка Замри • " : "Проверка движений • ") + playMode;
  step(playMode + " create");
  const { code } = await api("/api/sessions", {
    id,
    gameTitle: title,
    gameSnapshot: { title, mechanic, content, themeId: "joyrest" },
    mechanic,
    themeId: "joyrest",
    playMode,
    screenMode: "laptop",
  });
  const contexts = [];
  async function page(path, options, host = false) {
    const ctx = await browser.newContext(options);
    contexts.push(ctx);
    if (host)
      await ctx.addCookies([
        {
          name: "__Host-jr_s",
          value: cookie.slice("__Host-jr_s=".length),
          url: base,
          secure: true,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);
    const p = await ctx.newPage();
    p.setDefaultTimeout(28000);
    p.setDefaultNavigationTimeout(45000);
    p.on("pageerror", () => errors++);
    p.on("requestfailed", r => {
      if (["document","script","stylesheet"].includes(r.resourceType())) {
        const cause=(r.failure()?.errorText || "unknown").match(/^net::ERR_[A-Z_]+/)?.[0] || "load failed";
        (report.network ??= []).push([report.stage, r.resourceType(), cause]);
      }
    });
    for (let i = 0; ; ++i) {
      try {
        const response = await p.goto(base + path, { waitUntil: "domcontentloaded" });
        if (response.status() >= 500) throw Error("Page not available");
        if (path.startsWith("/play/")) {
          await p.getByLabel("Имя", { exact: true }).waitFor();
        }
        break;
      } catch (e) {
        done("load attempt " + (i + 1) + " " + e.name);
        if (i >= 2) throw e;
        await p.waitForTimeout(6000);
      }
    }
    return p;
  }
  try {
    step(playMode + " host");
    const host = await page("/host/" + code, { viewport: { width: 1200, height: 840 } }, true);
    await button(host, "Начать игру").waitFor();
    const users = [];
    for (let i = 0; i < (teams ? 3 : 2); i++) {
      step(playMode + " phone " + (i + 1));
      const p = await page("/play/" + code, phone);
      done("phone " + (i + 1) + " ready");
      users.push(p);
      await p.getByLabel("Имя", { exact: true }).fill(["Аня", "Борис", "Вика"][i]);
      if (teams && i === 2) {
        step(mechanic + " teams list");
        await button(p, "Обновить список команд").click();
        await p.getByLabel("Совы", { exact: false }).first().check();
        done(mechanic + " phone 3 chose team");
      } else if (teams) {
        await p.getByLabel("Новая команда (вы станете капитаном)").check();
        await p.getByLabel("Название команды").fill(["Совы", "Лисы"][i]);
      }
      step(mechanic + " " + playMode + " enter " + (i + 1));
      await button(p, "Играть").click();
      await p.locator(".play-head__name").waitFor();
      done("phone " + (i + 1) + " entered");
      await p.waitForTimeout(2500);
    }
    done("3 phones connected");
    step("open hall screen");
    const tv = await page("/screen/" + code, { viewport: { width: 1440, height: 900 } });
    const [a, b, c] = users;
    step(playMode + " start");
    await button(host, "Начать игру").click();
    if (mechanic === "freeze") {
      await freezeRound(host, tv, users, teams, path);
      return;
    }
    await tv.locator(".jr-mem-screen").waitFor();
    await a.locator(".jr-mem-player").waitFor();
    if (teams) {
      step("captains");
      await c.getByText("Отвечает капитан", { exact: true }).first().waitFor();
      assert.equal(await button(c, "Включить датчик").count(), 0);
      for (const p of [a, b]) {
        await p.evaluate(() => {
          window.DeviceMotionEvent = class {};
          window.sim = [0, 9.81, 0];
          setInterval(() => {
            const e = new Event("devicemotion");
            const [x, y, z] = window.sim;
            e.accelerationIncludingGravity = { x, y, z };
            window.dispatchEvent(e);
          }, 20);
        });
        await button(p, "Включить датчик").click();
        await p.getByText("Датчик готов", { exact: true }).waitFor();
      }
      done("two captains, one member, synthetic motion");
    }
    const scores = async (expected) => {
      const s = await api(path);
      assert.deepEqual(
        Object.values(s.leaderboard)
          .map((x) => x.score)
          .sort((a, b) => a - b),
        expected,
      );
    };
    async function round(name, n, expected) {
      step(playMode + " chain " + n + " " + name);
      await button(host, name).click();
      await tv.getByText("Приготовьтесь", { exact: true }).first().waitFor();
      const seq = [];
      for (let i = 0; i < n; i++) {
        const card = tv.locator(".jr-mem-card").nth(i).locator(":scope > b");
        await card.waitFor();
        seq.push(await card.innerText());
      }
      for (let j = 0; j < n; j++) {
        step(playMode + " input " + (j + 1) + "/" + n);
        await Promise.all(
          [a, b].map(async (p, k) => {
            await p
              .locator(".jr-mem-player")
              .getByText("Шаг " + (j + 1) + " из " + n, { exact: true })
              .first()
              .waitFor();
            const move = k === 1 && j === 0 ? (seq[0] === "Влево" ? "Вправо" : "Влево") : seq[j];
            if (teams) {
              await p.evaluate((v) => {
                window.sim = v;
              }, vectors[move]);
              await p.waitForTimeout(500);
              await p.evaluate(() => {
                window.sim = [0, 9.81, 0];
              });
            } else await p.locator(".jr-mem-pad button").filter({ hasText: move }).click();
          }),
        );
        if (j === 0) {
          assert.equal(await tv.locator(".jr-mem-screen .jr-mem-icon").count(), 0);
          for (const p of [a, b])
            assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
      }
      step(playMode + " score " + n);
      await button(host, "Зачесть раунд").click();
      await tv.locator(".jr-mem-results").waitFor();
      await a.locator(".jr-mem-player h2").filter({ hasText: "+100" }).waitFor();
      await scores(expected);
      done(playMode + " " + n + " steps, scores " + expected.join("/"));
    }
    if (!teams) {
      await round("Начать раунд", 3, [67, 100]);
      step("undo");
      await button(host, "Отменить зачёт и переиграть").click();
      await button(host, "Новая цепочка").waitFor();
      await scores([0, 0]);
      done("undo 0/0");
      await round("Новая цепочка", 3, [67, 100]);
    } else await round("Начать раунд", 3, [67, 100]);
    await round("Следующий раунд", 4, [142, 200]);
    await round("Следующий раунд", 5, [222, 300]);
    step(playMode + " awards");
    await host.locator(".jr-mem-host").getByRole("button", { name: "Награждение", exact: true }).click();
    for (let i = 0; i < 2; i++) {
      await button(host, "Открыть следующее место").click();
      await host.waitForTimeout(900);
    }
    await host.locator(".jr-mem-host").getByRole("button", { name: "Завершить игру", exact: true }).waitFor();
    assert.equal((await api(path)).state.stage, "podium");
    done(playMode + " podium");
  } catch (e) {
    report.gameError = e.name;
    throw e;
  } finally {
    await Promise.all(contexts.map((c) => c.close().catch(() => {})));
    await closeTest(id, teams ? 3 : 2);
    done(mechanic + " " + playMode + " session closed");
  }
}
// Use only the synthetic host, exact generated IDs, titles and start window of the interrupted test.
async function closeTest(id, count) {
  for (let i = 0; ; i++) {
    const row = await api("/api/sessions/" + id);
    if (row.state.phase === "finished") return;
    try {
      await api("/api/sessions/" + id + "/finish", { participantsCount: count });
    } catch (e) {
      if (i >= 4) throw e;
      await new Promise((resolve) => setTimeout(resolve, 8000));
      continue;
    }
    assert.equal((await api("/api/sessions/" + id)).state.phase, "finished");
    return;
  }
}
async function previousTest(uid) {
  const games = await api("/api/sessions?host=" + encodeURIComponent(uid));
  const own = games.filter(
    (g) =>
      g.hostId === uid &&
      /^freeze[a-f0-9]{16}$/.test(g.id) &&
      g.createdAt >= Date.parse("2026-12-12T14:10:05Z") &&
      g.createdAt < Date.parse("2026-12-12T14:12:42Z") &&
      g.gameTitle === "Проверка Замри • teams" &&
      g.playMode === "teams" &&
      g.mechanic === "freeze" &&
      g.gameSnapshot?.content?.hero === "joy" &&
      g.gameSnapshot?.content?.profile === "sensor" &&
      g.gameSnapshot?.content?.rounds === 1,
  );
  assert.ok(own.length <= 1);
  if (!own.length) {
    done("prior test lobby not listed");
    return;
  }
  const [g] = own;
  if (g.state.phase === "finished") {
    done("prior test lobby already closed");
    return;
  }
  assert.equal(g.state.phase, "lobby");
  await closeTest(g.id, 0);
  done("interrupted test lobby closed");
}
let browser;
try {
  await version();
  step("test login");
  assert.ok(process.env.LOAD_HOST_EMAIL && process.env.LOAD_HOST_PASSWORD);
  const login = await api("/api/auth/login", {
    email: process.env.LOAD_HOST_EMAIL,
    password: process.env.LOAD_HOST_PASSWORD,
  });
  step("check interrupted test");
  await previousTest(login.user.uid);
  browser = await chromium.launch();
  await run(browser, "teams", "freeze");
  await version();
  assert.equal(errors, 0);
  report.ok = true;
  step("complete");
} catch (e) {
  report.error = e.name;
  console.error("Stage", report.stage, e.name);
  process.exitCode = 1;
} finally {
  await browser?.close();
  writeFileSync("memory-report.json", JSON.stringify(report, null, 2));
}
