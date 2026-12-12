import { Reaction } from "../../src/mechanics/freeze/Reaction";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import QR from "qrcode";
import { Board, Figure, Poster, poses } from "./art";
import type { Frame, Game, Hero, Mode } from "./types";
import { useTilt } from "./motion";
import "./style.css";

const titles = { wall: "Пройди сквозь стену", mime: "Угадай персонажа" };
const heroes = { joy: "Джой", iskra: "Искра" };
const route: Game = location.pathname.endsWith("/wall") ? "wall" : "mime";
const address = (g: Game) => location.origin + "/motion/" + g;
const query = new URLSearchParams(location.hash.slice(1));
const [screenRoom, screenKey] = (query.get("watch") || "").split(".");
const stored = query.get("room");
const startCode = screenKey ? screenRoom : stored;
const sessionKey = (code: string) => "joy-duo-" + code;
function storedKey() {
  try {
    return stored ? sessionStorage.getItem(sessionKey(stored)) : null;
  } catch {
    return null;
  }
}
const credential = screenKey || storedKey();
const API = "/api/duo";
type Data = Record<string, unknown>;
type Perform = (action: string, data?: Data) => Promise<boolean>;
const tiltText = {
  off: "Наклоняйте телефон вбок или выберите позу кнопкой.",
  waiting: "Держите телефон вертикально и спокойно около секунды.",
  ready: "Наклоните влево, держите прямо или наклоните вправо.",
  lost: "Датчик не отвечает. Вернитесь к кнопкам.",
  denied: "Нет доступа к движению. Используйте кнопки.",
};
function Pair({ f }: { f: Frame }) {
  const url = address(f.game) + "#join=" + f.code;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [copied, set] = useState(false);
  useEffect(() => {
    if (canvas.current) void QR.toCanvas(canvas.current, url, { width: 320, margin: 4, color: { dark: "#17112b" } });
  }, [url]);
  return (
    <div className="pair">
      <canvas ref={canvas} aria-label="QR для входа в комнату" />
      <div>
        <h3>Вход в игру</h3>
        <span>Отсканируйте QR-код</span>
        <strong>
          {f.code.slice(0, 3)} {f.code.slice(3)}
        </strong>
        <button
          className="small"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url);
              set(true);
              setTimeout(() => set(false), 2300);
            } catch {
              window.prompt("Ссылка для игроков", url);
            }
          }}
        >
          {copied ? "Скопировано" : "Копировать ссылку"}
        </button>
      </div>
    </div>
  );
}
function Settings({
  send,
  busy,
  tilt,
  joinFirst,
}: {
  send: Perform;
  busy: boolean;
  tilt: ReturnType<typeof useTilt>;
  joinFirst: boolean;
}) {
  const [joining, join] = useState(joinFirst),
    [code, room] = useState(query.get("join") || ""),
    [name, nickname] = useState("");
  const wall = route === "wall";
  const [hero, change] = useState<Hero>(new URLSearchParams(location.search).get("hero") === "iskra" ? "iskra" : "joy");
  const [mode, choose] = useState<Mode>("solo"),
    [total, count] = useState(5),
    [topic, filter] = useState("Все"),
    [price, cost] = useState(100),
    [seconds, limit] = useState(15);
  const max = wall ? 20 : topic === "Эмоция" ? 2 : topic === "Действие" ? 3 : topic === "Профессия" ? 5 : 10;
  const solo = mode === "solo";
  return (
    <main className="entry layout">
      <div className="showcase">
        <Poster hero={hero} wall={wall} />
        <div className="roster">
          {(["joy", "iskra"] as const).map((h) => (
            <button key={h} aria-pressed={hero === h} onClick={() => change(h)}>
              <span>
                <Figure hero={h} n={3} />
              </span>
              {heroes[h]}
            </button>
          ))}
        </div>
      </div>
      <div className="intro">
        <span className="kicker">
          {wall ? "Игра на реакцию" : "Пантомима"}　✦　{wall ? "20 стен" : "10 сцен"}
        </span>
        <h1>{titles[route]}</h1>
        {joining ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send("join", { code, name });
            }}
          >
            <p>Один телефон на игрока или команду.</p>
            <label>
              Код игры
              <input
                required
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                pattern="[0-9]{6}"
                value={code}
                onChange={(e) => room(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <label>
              Ваше имя или команда
              <input
                required
                autoComplete="off"
                maxLength={24}
                value={name}
                onChange={(e) => nickname(e.target.value)}
              />
            </label>
            <button disabled={busy || code.length !== 6 || !name.trim()} className="primary">
              Войти в игру
            </button>
            <button type="button" className="link" onClick={() => join(false)}>
              Назад
            </button>
          </form>
        ) : (
          <>
            <p>
              {wall
                ? "Выберите позу, которая пройдёт в вырез. Решает момент, когда стена приблизится."
                : "Угадайте профессию, действие или эмоцию по жестам героини. На каждую сцену — один ответ."}
            </p>
            <div className="tabs">
              <button aria-pressed={solo} onClick={() => choose("solo")}>
                Один игрок
              </button>
              <button aria-pressed={!solo} onClick={() => choose("group")}>
                Я ведущий
              </button>
            </div>
            {!solo && (
              <p className="sub">На экране зала гости увидят QR-код. Каждая команда играет с одного телефона.</p>
            )}
            <div className="fields">
              <label>
                {wall ? "Стен" : "Сцен"}
                <select value={Math.min(total, max)} onChange={(e) => count(+e.target.value)}>
                  {Array.from(new Set([3, 5, 10, 20, max]))
                    .filter((i) => i <= max)
                    .map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                </select>
              </label>
              <label>
                Цена раунда
                <select value={price} onChange={(e) => cost(+e.target.value)}>
                  {[50, 100, 150, 200].map((n) => (
                    <option key={n} value={n}>
                      {n} баллов
                    </option>
                  ))}
                </select>
              </label>
              {!wall && (
                <>
                  <label>
                    Категория
                    <select value={topic} onChange={(e) => filter(e.target.value)}>
                      {["Все", "Профессия", "Действие", "Эмоция"].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    На ответ
                    <select value={seconds} onChange={(e) => limit(+e.target.value)}>
                      {[15, 20, 30].map((n) => (
                        <option value={n} key={n}>
                          {n} с
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
            {wall && solo && <Steer tilt={tilt} />}
            {!wall && !solo && (
              <label className="oral">
                <input
                  type="checkbox"
                  checked={mode === "oral"}
                  onChange={(e) => choose(e.target.checked ? "oral" : "group")}
                />{" "}
                Команды отвечают вслух
              </label>
            )}
            <button
              className="primary"
              disabled={busy || !!(wall && solo && tilt.active && tilt.status !== "ready")}
              onClick={() => void send("create", { game: route, mode, hero, price, total, topic, seconds })}
            >
              {solo ? "Начать игру" : "Создать зал"}
              <span aria-hidden="true">→</span>
            </button>
            <button className="link" onClick={() => join(true)}>
              Войти по коду
            </button>
          </>
        )}
      </div>
    </main>
  );
}
function Steer({ tilt }: { tilt: ReturnType<typeof useTilt> }) {
  return (
    <div className="steer">
      <button className="small" onClick={tilt.active ? tilt.stop : tilt.enable}>
        {tilt.active ? "Перейти на кнопки" : "Включить наклоны"}
      </button>
      <span>
        {tilt.active && tilt.status === "ready"
          ? ["← Влево", "↑ Прямо", "→ Вправо"][tilt.lane]
          : tilt.status === "off"
            ? "Сейчас работают кнопки"
            : tiltText[tilt.status]}
      </span>
    </div>
  );
}
function Table({ f, send }: { f: Frame; send: Perform }) {
  const judge = f.role === "host" && f.phase === "review" && f.game === "mime";
  const end = f.phase === "end";
  const scores = f.phase === "result" || end;
  const list = scores ? [...f.entries].sort((a, b) => b.points - a.points) : f.entries;
  return (
    <ol className="list">
      {list.map((p, i) => (
        <li key={p.id} className={p.id === f.mine ? "mine" : ""}>
          <span className="rank">{scores ? list.findIndex((x) => x.points === p.points) + 1 : i + 1}</span>
          <div>
            <b>{p.name}</b>
            {judge && f.mode !== "oral" && <small>{p.text || "Нет ответа"}</small>}
            {p.missed && !end && <small>Нет сигнала</small>}
          </div>
          {judge ? (
            p.sent || f.mode === "oral" ? (
              <button
                className="small"
                aria-pressed={!!p.ok}
                onClick={() => void send("judge", { id: p.id, ok: !p.ok })}
              >
                {p.ok ? "✓ Зачтено" : "Зачесть"}
              </button>
            ) : null
          ) : scores ? (
            <span className="score">
              {!end && p.ok && <em>+{f.price}　</em>}
              {p.points}
            </span>
          ) : f.phase === "review" ? (
            <span>{p.ok ? "Проход" : p.missed ? "Повтор" : "Промах"}</span>
          ) : f.phase === "play" && p.sent ? (
            <span>✓</span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
function Lobby({ f, send, busy, tilt }: { f: Frame; send: Perform; busy: boolean; tilt: ReturnType<typeof useTilt> }) {
  const host = f.role === "host",
    guest = f.role === "guest",
    [name, rename] = useState("");
  return (
    <main className="layout lobby">
      <div>
        <span className="kicker">
          {heroes[f.hero]}　✦　Раундов {f.total}
        </span>
        <h1>{titles[f.game]}</h1>
        {guest || f.mode === "oral" ? <Poster hero={f.hero} wall={f.game === "wall"} /> : <Pair f={f} />}
      </div>
      <div>
        <h2>
          {guest ? "Вы в игре" : "Участники"} · {f.entries.length}
        </h2>
        {host && f.mode === "oral" && (
          <form
            className="team"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await send("team", { name })) rename("");
            }}
          >
            <input
              required
              value={name}
              onChange={(e) => rename(e.target.value)}
              maxLength={24}
              placeholder="Команда"
              aria-label="Команда"
            />
            <button className="small" disabled={!name.trim() || busy}>
              Добавить
            </button>
          </form>
        )}
        <Table f={f} send={send} />
        {host ? (
          <>
            <a
              className="secondary"
              target="_blank"
              rel="noopener noreferrer"
              href={address(f.game) + "#watch=" + f.code + "." + f.screen}
            >
              Экран зала ↗
            </a>
            <p className="sub">Выведите эту вкладку на телевизор. Пульт с ответами оставьте у себя.</p>
            <button className="primary" disabled={!f.entries.length || busy} onClick={() => void send("start")}>
              Начать игру
            </button>
          </>
        ) : (
          <>
            {guest && f.game === "wall" && <Steer tilt={tilt} />}
            <p>Ждём старта от ведущего</p>
          </>
        )}
      </div>
    </main>
  );
}
function Round({
  f,
  send,
  busy,
  tilt,
  clock,
}: {
  f: Frame;
  send: Perform;
  busy: boolean;
  tilt: ReturnType<typeof useTilt>;
  clock: () => number;
}) {
  const [text, setText] = useState(""),
    [choice, select] = useState(-2),
    [now, tick] = useState(clock);
  const delivered = useRef(false),
    lost = useRef(false);
  const host = f.role === "host",
    solo = f.role === "solo",
    screen = f.role === "screen",
    player = solo || f.role === "guest",
    wall = f.game === "wall";
  const play = f.phase === "play",
    review = f.phase === "review",
    result = f.phase === "result";
  const me = f.entries.find((x) => x.id === f.mine);
  const picked = tilt.active ? (f.options?.[tilt.lane] ?? -2) : choice;
  const selected = useRef(picked);
  selected.current = picked;
  const active = useRef(tilt.active);
  active.current = tilt.active;
  const call = useRef(send);
  call.current = send;
  const timer = useRef(clock);
  timer.current = clock;
  useEffect(() => {
    if (!play) return;
    const visibility = () => {
      if (document.hidden) lost.current = true;
    };
    document.addEventListener("visibilitychange", visibility);
    const iv = setInterval(() => {
      const at = timer.current();
      tick(at);
      if (player && wall && at >= f.until && !delivered.current && !me?.sent) {
        delivered.current = true;
        const missing =
          lost.current ||
          document.hidden ||
          at - f.until > 500 ||
          (active.current && tilt.controller.current.state(performance.now()) !== "ready");
        const mark = missing ? -1 : selected.current;
        void call.current("reply", { mark }).then((ok) => {
          if (!ok && timer.current() <= f.until + 850)
            setTimeout(() => {
              void call.current("reply", { mark });
            }, 280);
        });
      }
    }, 40);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [play, f.ticket, me?.sent]);
  useEffect(() => {
    if (!player || !wall || !play || tilt.active) return;
    const key = (e: KeyboardEvent) => {
      const index = ["ArrowLeft", "ArrowUp", "ArrowRight"].indexOf(e.key);
      if (index >= 0 && timer.current() < f.until) {
        e.preventDefault();
        select(f.options![index]!);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [play, f.ticket, tilt.active]);
  const disabled = busy || now >= f.until || now < f.from;
  const headline = wall
    ? "Подберите позу"
    : f.kind === "Профессия"
      ? "Кто это?"
      : f.kind === "Действие"
        ? "Что делает героиня?"
        : "Что за эмоция?";
  const totalSent = f.entries.filter((x) => x.sent).length;
  return (
    <main className={"layout round " + (screen ? "big" : "")}>
      <div className="leftSide">
        <div className="over">
          <span className="kicker">
            {heroes[f.hero]}　✦　{f.price} баллов
          </span>
          <b>
            {wall ? "Стена" : "Сцена"} {f.index + 1} / {f.total}
          </b>
        </div>
        <Board f={f} now={now} pick={result ? me?.mark : picked} />
        {screen && <h2 className="center">{result ? f.answer : review ? "Ведущий проверяет ответы" : headline}</h2>}
      </div>
      {!screen && (
        <div className="controls">
          {play && player && wall && (
            <>
              <h2>{now >= f.until ? "Проверяем позу…" : "Подберите позу"}</h2>
              <div className="poses">
                {f.options?.map((n, i) => (
                  <button
                    key={n}
                    disabled={now >= f.until || tilt.active}
                    aria-label={"Поза " + (i + 1)}
                    aria-pressed={picked === n}
                    onClick={() => select(n)}
                  >
                    <Figure hero={f.hero} n={n} />
                    <b>{["←", "↑", "→"][i]}</b>
                  </button>
                ))}
              </div>
              <p className="sub">
                {tilt.active ? tiltText[tilt.status] : "Нажмите на нужную фигуру. До контакта выбор можно изменить."}
              </p>
              {tilt.active && <Steer tilt={tilt} />}
            </>
          )}
          {play &&
            player &&
            !wall &&
            (me?.sent ? (
              <>
                <h2>Ответ принят</h2>
                <p>{me.text}</p>
                <small>Проверяем после окончания сцены</small>
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!disabled && text.trim()) void send("reply", { text });
                }}
              >
                <h2>{headline}</h2>
                <input
                  aria-label="Ваш ответ"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={72}
                  enterKeyHint="send"
                  placeholder="Ваш ответ"
                  autoComplete="off"
                />
                <button className="primary" disabled={disabled || !text.trim()}>
                  Ответить
                </button>
                {solo ? (
                  <button className="link" type="button" disabled={disabled} onClick={() => void send("pass")}>
                    Показать ответ
                  </button>
                ) : (
                  <p className="sub">У команды одна попытка</p>
                )}
              </form>
            ))}
          {host && (play || review) && (
            <>
              <span className="kicker">Только на пульте</span>
              <h2>{f.answer}</h2>
              {!wall && <p className="sub">Подойдут также варианты «{f.aliases?.slice(0, 3).join("», «")}»</p>}
              {play ? (
                <>
                  <h3>{f.mode === "oral" ? "Слушайте команды" : "Ответы " + totalSent + " / " + f.entries.length}</h3>
                  {(f.mode === "oral" || totalSent === f.entries.length) && !wall && (
                    <button className="primary" disabled={disabled} onClick={() => void send("pass")}>
                      Проверить ответы
                    </button>
                  )}
                </>
              ) : (
                <>
                  <h3>{wall ? "Проверка стены" : "Подтвердите ответы"}</h3>
                  <Table f={f} send={send} />
                  <button className="primary" disabled={busy} onClick={() => void send("publish")}>
                    Зачесть раунд
                  </button>
                </>
              )}
              <div className="actions">
                <button disabled={busy} className="small" onClick={() => void send("repeat")}>
                  Повторить
                </button>
                {f.replaceable && (
                  <button className="small" disabled={busy} onClick={() => void send("replace")}>
                    Заменить сцену
                  </button>
                )}
              </div>
            </>
          )}
          {review && !host && (
            <>
              <h2>Ответы у ведущего</h2>
              <p>Дождитесь результатов</p>
            </>
          )}
          {result && (
            <>
              <div className="duo-response">
                {me && !me.missed && (
                  <div className="duo-reaction">
                    <Reaction hero={f.hero} mood={me.ok ? 2 : 3} recover={!me.ok} />
                  </div>
                )}
                <span className="kicker">
                  {me
                    ? me.missed
                      ? "Нет сигнала"
                      : me.ok
                        ? "Верно　+" + f.price + " баллов"
                        : wall
                          ? "Промах"
                          : "Не угадали"
                    : "Итоги раунда"}
                </span>
                <h2>{f.answer}</h2>
                {wall && me && !me.ok && !me.missed && (
                  <p>
                    {me.mark !== undefined && me.mark >= 0 ? "Красным показано, что задело стену." : "Поза не выбрана."}
                  </p>
                )}
              </div>
              {me?.text && <p className="sub">Ваш ответ — {me.text}</p>}
              {me?.missed && <p className="sub">Проверить позу не удалось. Повторите стену.</p>}
              {solo ? (
                <h3>
                  Ваш счёт　{me?.points} из {(f.index + 1) * f.price}
                </h3>
              ) : (
                <Table f={f} send={send} />
              )}
              {(solo || host) && (
                <>
                  <button className="primary" disabled={busy} onClick={() => void send("next")}>
                    {f.index + 1 === f.total ? "Награждение" : wall ? "Следующая стена" : "Следующая сцена"}
                  </button>
                  {(host || me?.missed || wall) && (
                    <button className="link" disabled={busy} onClick={() => void send("repeat")}>
                      {me?.missed ? "Повторить стену" : "Отменить зачёт и повторить"}
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
      {screen && result && (
        <div className="hallScores">
          <Table f={f} send={send} />
        </div>
      )}
    </main>
  );
}
function App() {
  const [f, display] = useState<Frame | null>(null),
    [busy, wait] = useState(false),
    [error, alert] = useState(""),
    [expired, end] = useState(false),
    [confirm, ask] = useState(false);
  const identity = useRef({ key: credential, code: startCode });
  const current = useRef<Frame | null>(null),
    pending = useRef(false),
    serial = useRef(0),
    accepted = useRef(0),
    time = useRef({ offset: 0, lag: Infinity });
  const tilt = useTilt();
  const game = f?.game ?? route;
  const clock = () => Math.round(performance.now() + time.current.offset);
  useEffect(() => {
    document.title = titles[game] + " · JoyRest Play";
    document.documentElement.dataset.game = game;
    for (const h of ["joy", "iskra"] as const) {
      const im = new Image();
      im.src = poses(h);
    }
  }, [game]);
  const send: Perform = async (action, extras = {}) => {
    const poll = action === "poll";
    if (!poll && pending.current) return false;
    const index = ++serial.current;
    if (!poll) {
      pending.current = true;
      wait(true);
      alert("");
    }
    const before = performance.now();
    const cancel = new AbortController(),
      timeout = setTimeout(() => cancel.abort(), 6500);
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        signal: cancel.signal,
        body: JSON.stringify({ action, ...identity.current, ticket: current.current?.ticket, ...extras }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (index < accepted.current) return false;
        if (action === "close" && res.status === 404) {
          location.replace(address(game));
          return true;
        }
        if ((res.status === 404 || res.status === 403) && identity.current.key) end(true);
        if (!poll || res.status !== 409) alert(data.reason || "Не удалось выполнить действие.");
        return false;
      }
      if (data.closed) {
        location.replace(address(game));
        return true;
      }
      const state = data as Frame;
      if (state.key) {
        identity.current = { key: state.key, code: state.code };
        try {
          sessionStorage.setItem(sessionKey(state.code), state.key);
          history.replaceState(null, "", address(state.game) + "#room=" + state.code);
        } catch {
          /* A private tab can play without storage. */
        }
      }
      if (
        current.current &&
        (state.seq < current.current.seq || (state.seq === current.current.seq && index < accepted.current))
      )
        return true;
      const elapsed = performance.now() - before;
      if (elapsed < time.current.lag || (state.ticket !== current.current?.ticket && elapsed < 180)) {
        time.current = { lag: elapsed, offset: state.now - before - elapsed / 2 };
      }
      if (!poll || current.current?.seq !== state.seq) {
        if (current.current?.phase !== state.phase || current.current?.ticket !== state.ticket) {
          window.scrollTo(0, 0);
          if (state.phase === "result" && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        }
        current.current = state;
        display(state);
      }
      accepted.current = index;
      if (poll) alert((old) => (old.startsWith("Связь") ? "" : old));
      return true;
    } catch {
      if (index >= accepted.current)
        alert("Связь прервалась. Проверьте сеть." + (identity.current.key ? " Восстанавливаем игру…" : ""));
      return false;
    } finally {
      clearTimeout(timeout);
      if (!poll) {
        pending.current = false;
        wait(false);
      }
    }
  };
  useEffect(() => {
    if (expired || f?.phase === "end") return;
    let live = true,
      t = 0;
    async function sync() {
      if (!live) return;
      const room = current.current;
      const diff = room ? room.until - clock() : Infinity;
      if (identity.current.key && identity.current.code && !pending.current && !document.hidden) await send("poll");
      if (live) t = window.setTimeout(sync, room?.phase === "play" && diff < 1800 ? 460 : 1000);
    }
    void sync();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [expired, f?.code, f?.phase]);
  function quit() {
    if (f && (f.role === "host" || f.role === "solo")) void send("close");
    else location.replace(address(game));
  }
  const screen = f?.role === "screen";
  return (
    <div className={"app " + (screen ? "screen" : "")}>
      <header>
        <a
          className="brand"
          href="/motion"
          onClick={(e) => {
            if (f) {
              e.preventDefault();
              ask(true);
            }
          }}
        >
          <i />
          <i />
          <i />
          JoyRest <em>Play</em>
        </a>
        {!f ? (
          <nav>
            <a href="/motion">К играм</a>
          </nav>
        ) : (
          <nav>
            {!screen && f.role !== "solo" && <b>{f.code}</b>}
            <button className="small" onClick={() => ask(true)}>
              {f.role === "host" ? "Закрыть зал" : "Выйти"}
            </button>
          </nav>
        )}
      </header>
      {error && !expired && (
        <div role="alert" className="error">
          {error}
          <button onClick={() => alert("")} aria-label="Скрыть">
            ×
          </button>
        </div>
      )}
      {expired ? (
        <main className="center">
          <h2>Комната закрыта</h2>
          <a className="secondary" href={address(game)}>
            Новая игра
          </a>
        </main>
      ) : !f ? (
        credential ? (
          <main className="center">
            <h2>Подключаемся…</h2>
            <a className="secondary" href={address(game)}>
              Вернуться
            </a>
          </main>
        ) : (
          <Settings send={send} busy={busy} tilt={tilt} joinFirst={!!query.get("join")} />
        )
      ) : f.phase === "lobby" ? (
        <Lobby f={f} send={send} busy={busy} tilt={tilt} />
      ) : f.phase === "end" ? (
        <main className="layout finish">
          <Poster hero={f.hero} wall={false} />
          <div>
            <span className="kicker">Награждение　✦　{titles[game]}</span>
            <h1>{f.role === "solo" ? f.entries[0]!.points + " из " + f.price * f.total : "Результаты"}</h1>
            <Table f={f} send={send} />
            {!screen && (
              <button className="primary" onClick={quit}>
                Сыграть ещё раз
              </button>
            )}
          </div>
        </main>
      ) : (
        <Round key={f.ticket} f={f} send={send} busy={busy} clock={clock} tilt={tilt} />
      )}
      {confirm && (
        <div className="veil">
          <section role="dialog" aria-modal="true">
            <h2>{f?.role === "host" ? "Закрыть зал для всех?" : "Выйти из игры?"}</h2>
            <button className="secondary" onClick={() => ask(false)}>
              Продолжить
            </button>
            <button className="link" onClick={quit}>
              {f?.role === "host" ? "Закрыть зал" : "Выйти"}
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("room")!).render(<App />);
