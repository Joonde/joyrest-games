// Проверка на тестовой платформе. Только свои сессии, только синтетические участники.
// В отчёт идут этапы и суммы, без cookie, кодов подключения и данных ведущего.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = "https://test.games.joy-rest.ru";
const report = {
  version: process.env.GITHUB_SHA,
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
  const r = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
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
async function run(browser, playMode) {
  await version();
  const teams = playMode === "teams",
    profile = teams ? "tilt" : "tap";
  const id = "memory" + randomBytes(8).toString("hex");
  const path = "/api/sessions/" + id;
  const content = { rounds: 3, price: 100, pace: 1300, seconds: 3, profile };
  const title = "Проверка движений • " + playMode;
  step(playMode + " create");
  const { code } = await api("/api/sessions", {
    id,
    gameTitle: title,
    gameSnapshot: { title, mechanic: "memory", content, themeId: "joyrest" },
    mechanic: "memory",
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
    p.setDefaultTimeout(18000);
    p.on("pageerror", () => errors++);
    await p.goto(base + path, { waitUntil: "domcontentloaded" });
    return p;
  }
  try {
    step(playMode + " host");
    const host = await page("/host/" + code, { viewport: { width: 1200, height: 840 } }, true);
    await button(host, "Начать игру").waitFor();
    const tv = await page("/screen/" + code, { viewport: { width: 1440, height: 900 } });
    const users = [];
    for (let i = 0; i < (teams ? 3 : 2); i++) {
      step(playMode + " phone " + (i + 1));
      const p = await page("/play/" + code, phone);
      users.push(p);
      await p.getByLabel("Имя", { exact: true }).fill(["Аня", "Борис", "Вика"][i]);
      if (teams && i === 2) {
        await button(p, "Обновить список команд").click();
        await p.getByLabel("Совы", { exact: false }).first().check();
      } else if (teams) {
        await p.getByLabel("Новая команда (вы станете капитаном)").check();
        await p.getByLabel("Название команды").fill(["Совы", "Лисы"][i]);
      }
      await button(p, "Играть").click();
      await p.locator(".play-head__name").waitFor();
    }
    const [a, b, c] = users;
    step(playMode + " start");
    await button(host, "Начать игру").click();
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
  } finally {
    await Promise.all(contexts.map((c) => c.close().catch(() => {})));
    await api(path + "/finish", { participantsCount: teams ? 3 : 2 });
    done(playMode + " session closed");
  }
}
let browser;
try {
  await version();
  step("test login");
  assert.ok(process.env.LOAD_HOST_EMAIL && process.env.LOAD_HOST_PASSWORD);
  await api("/api/auth/login", { email: process.env.LOAD_HOST_EMAIL, password: process.env.LOAD_HOST_PASSWORD });
  browser = await chromium.launch();
  await run(browser, "solo");
  await run(browser, "teams");
  await version();
  assert.equal(errors, 0);
  report.ok = true;
  step("complete");
} catch (e) {
  console.error("Stage", report.stage, e.name, e.message.slice(0, 350));
  process.exitCode = 1;
} finally {
  await browser?.close();
  writeFileSync("memory-report.json", JSON.stringify(report, null, 2));
}
