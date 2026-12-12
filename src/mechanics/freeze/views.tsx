import { useEffect, useRef, useState } from "react";
import { useServerNow } from "../../components/live/useServerNow";
import type { PlayerViewProps, ViewProps } from "../types";
import { clock } from "../../data";
import {
  clipFor,
  cues,
  choreography,
  clips,
  heroes,
  elapsed,
  prep,
  grace,
  hold,
  labels,
  moment,
  read,
  replyOf,
  timeline,
  type Settings,
  type Reply,
  type Round,
} from "./logic";
import { Attempt, Sensor } from "./sensor";
import { useBeat } from "./sound";
import move0 from "./neon-0.webp";
import move1 from "./neon-1.webp";
import move2 from "./neon-2.webp";
import iskra0 from "./iskra-0.webp";
import iskra1 from "./iskra-1.webp";
import iskra2 from "./iskra-2.webp";
import joy0 from "./joy-0.webp";
import joy1 from "./joy-1.webp";
import joy2 from "./joy-2.webp";
import joyD0 from "./joy-d0.webp";
import joyD1 from "./joy-d1.webp";
import joyD2 from "./joy-d2.webp";
import joyD3 from "./joy-d3.webp";
import joyD4 from "./joy-d4.webp";
import joyD5 from "./joy-d5.webp";
import iskraD0 from "./iskra-d0.webp";
import iskraD1 from "./iskra-d1.webp";
import iskraD2 from "./iskra-d2.webp";
import iskraD3 from "./iskra-d3.webp";
import iskraD4 from "./iskra-d4.webp";
import iskraD5 from "./iskra-d5.webp";
import { Reaction } from "./Reaction";
import "./freeze.css";
const danceSheets = {
  joy: [joyD0, joyD1, joyD2, joyD3, joyD4, joyD5],
  iskra: [iskraD0, iskraD1, iskraD2, iskraD3, iskraD4, iskraD5],
};

const sheets = {
  neon: [move0, move1, move2],
  iskra: [iskra0, iskra1, iskra2],
  joy: [joy0, joy1, joy2],
};
const image = (url: string) => "url(" + url + ")";
const frames = { neon: sheets.neon.map(image), iskra: sheets.iskra.map(image), joy: sheets.joy.map(image) };
function countText(n: number) {
  return n + " " + (n < 5 ? "остановки" : "остановок");
}
export function Screen({ session: s, content }: ViewProps<Settings>) {
  const st = s.state,
    r = read(st.result),
    playing = r?.phase === "play",
    preview = s.id === "preview";
  const now = useServerNow(34, !!playing || !r);
  const time = r && playing ? moment(r, elapsed(s, now)) : null;
  const { audible, toggle } = useBeat(r, st.startedAt, st.step, preview);
  const c = r?.settings ?? content,
    track = clipFor(c, r?.number),
    seconds = time ? Math.max(0, Math.ceil((time.duration - Math.max(0, time.ms)) / 1000)) : track.duration;
  const stop = time?.mode === "react" || time?.mode === "hold";
  const run = time?.mode === "move",
    ready = time?.mode === "ready",
    done = time?.mode === "done",
    scored = r?.phase === "score";
  const title = !r
    ? "Замри!"
    : r.phase === "pause"
      ? "Пауза"
      : scored
        ? "Результаты"
        : done
          ? "Финиш!"
          : ready
            ? String(Math.ceil(-time.ms / 1000))
            : stop
              ? "СТОП"
              : "Двигайся!";
  const text = !r
    ? countText(track.stops.length) + " · " + track.duration + " с"
    : scored
      ? "Баллы за раунд"
      : r.phase === "pause"
        ? "Попробуем заново"
        : done
          ? "Сверяем остановки"
          : ready
            ? "Приготовься"
            : stop
              ? time.mode === "react"
                ? "Остановись"
                : c.profile === "tap"
                  ? "Не нажимай на кнопку"
                  : "Держи телефон неподвижно"
              : c.profile === "tap"
                ? "Нажимай в ритм"
                : "Двигай рукой в такт";
  const beats = ((time ? time.music : r ? 0 : now * 0.64) * track.bpm) / 60000;
  const hero = c.hero ?? "neon";
  const trackIndex = (c.first + (r?.number ?? 1) - 1) % clips.length;
  const dance = c.dance && hero !== "neon" ? choreography(trackIndex, beats) : null;
  const catalogue = hero === "neon" ? null : danceSheets[hero];
  const cycle = Math.floor(beats / 4);
  const style = [0, 1, 2, cycle % 2 ? 2 : 1, cycle % 2][trackIndex]!;
  // Tracks F04 and F05 alternate between two moves in the same round.
  useEffect(() => {
    if (typeof Image === "undefined") return;
    if (c.dance && catalogue) {
      const warm = catalogue.map((src) => {
        const img = new Image();
        img.src = src;
        return img;
      });
      return () => {
        warm.length = 0;
      };
    }
    if (trackIndex < 3) return;
    const pair = trackIndex === 3 ? [1, 2] : [0, 1];
    const warm = pair.map((i) => {
      const img = new Image();
      img.src = sheets[hero][i]!;
      return img;
    });
    return () => {
      warm.length = 0;
    };
  }, [hero, trackIndex, c.dance, catalogue]);
  const frame = dance?.frame ?? Math.floor(12 * beats) % 24;
  const progress = time ? Math.min(1, Math.max(0, time.ms / time.duration)) : scored ? 1 : 0;
  const plan = r ? timeline(r) : { stops: track.stops.map((t) => t * 1000), duration: track.duration * 1000 };
  return (
    <div
      className={
        "jr-ice ice-screen" + (dance ? " ice-dance" : "") + (stop ? " ice-stop" : "") + (scored ? " ice-score" : "")
      }
      data-mode={time?.mode ?? r?.phase ?? "idle"}
    >
      <div className="ice-lights" />
      <div className="ice-ring" />
      <div className="ice-stage" />
      {scored && hero !== "neon" && r.rows.length > 0 ? (
        <div className="ice-reaction">
          {r.rows.every((row) => row.delta === c.price) ? (
            <Reaction hero={hero} mood={2} />
          ) : r.rows.every((row) => row.delta === 0) ? (
            <Reaction hero={hero} mood={3} recover />
          ) : (
            <Reaction hero={hero} mood={4} />
          )}
        </div>
      ) : (
        <div
          className="ice-hero"
          data-hero={hero}
          role="img"
          aria-label={heroes[hero]}
          style={{
            backgroundImage: dance && catalogue ? image(catalogue[dance.style]!) : frames[hero][style],
            backgroundSize: dance ? "800% 600%" : undefined,
            backgroundPosition: dance
              ? ((frame % 8) * 100) / 7 + "% " + Math.floor(frame / 8) * 20 + "%"
              : (frame % 6) * 20 + "% " + (Math.floor(frame / 6) * 100) / 3 + "%",
          }}
        />
      )}
      <div className="ice-info">
        <strong>
          JoyRest <i>Play</i>
        </strong>
        <span>
          Раунд {r?.number ?? 1} / {c.rounds}
        </span>
      </div>
      <div className="ice-caption">
        <div className="ice-tag">
          <span className="ice-wave">
            {[0.48, 0.88, 0.6, 1, 0.68, 0.38].map((h, i) => (
              <b key={i} style={{ height: (stop ? 54 : h * (70 + 30 * Math.sin(beats * 6 + i))) + "%" }} />
            ))}
          </span>
          {track.id}　{track.name}
        </div>
        <h1>{run && dance ? cues[dance.style] : title}</h1>
        <p>
          {run && dance
            ? dance.soon
              ? "Дальше · " + cues[dance.next]
              : "Повторяй за " + (hero === "joy" ? "Джой" : "Искрой")
            : text}
        </p>
        {stop && (
          <div className="ice-fill">
            <span style={{ width: Math.max(0, ((time.ms - time.stop - grace) * 100) / hold) + "%" }} />
          </div>
        )}
        {scored && (
          <div className="ice-results">
            {r.rows
              .slice()
              .sort((x, y) => y.delta - x.delta)
              .slice(0, 3)
              .map((x) => (
                <div key={x.pid}>
                  <b>{s.leaderboard[x.pid]?.name ?? "Игрок"}</b> <i>+{x.delta}</i>
                </div>
              ))}
          </div>
        )}
        {!r && !preview && (
          <button className="ice-music" type="button" onClick={() => void toggle()}>
            {audible ? "♫  Звук включён" : "♫  Включить звук"}
          </button>
        )}
        {r && !preview && (
          <button className="ice-music" type="button" onClick={() => void toggle()}>
            {audible ? "♫  Выключить звук" : "♫  Включить звук"}
          </button>
        )}
      </div>
      <div className="ice-bottom">
        <div>
          <span>
            {stop && r
              ? "Стоп № " + (r.slots[time.at]! + 1)
              : run
                ? dance
                  ? "В ритме · " + ((Math.floor(beats) % 8) + 1) + " / 8"
                  : "В ритме"
                : c.profile === "sensor"
                  ? "Датчик движения"
                  : "Кнопка в ритм"}
          </span>
          <b>{scored ? c.price + " баллов максимум" : seconds + " с"}</b>
        </div>
        <div className="ice-progress">
          <span style={{ width: progress * 100 + "%" }} />
          {!dance &&
            plan.stops.map((t) => (
              <b
                key={t}
                className={progress >= t / plan.duration ? "ice-past" : ""}
                style={{ left: (t * 100) / plan.duration + "%" }}
              />
            ))}
        </div>
      </div>
    </div>
  );
}
type MotionApi = typeof DeviceMotionEvent & { requestPermission?: () => Promise<string> };
type Capture = { step: number; meter: Attempt; start: number; out?: Reply };
const currentTime = () => Date.now() + clock.offset();
function marksText(r: Round, pid: string) {
  const row = r.rows.find((x) => x.pid === pid);
  return row ? (
    <>
      <h2>
        {row.hit} из {row.marks.length} · +{row.delta}
      </h2>
      <ol className="ice-detail">
        {row.marks.map((v, i) => (
          <li key={i}>
            {clipFor(r.settings, r.number).stops[i]?.toLocaleString("ru-RU")} с　{labels[v]}
          </li>
        ))}
      </ol>
    </>
  ) : (
    <p>Раунд завершён</p>
  );
}
export function Player({
  session: s,
  content,
  role,
  pid,
  sending,
  onAnswer,
  myAnswer,
  onReadiness,
}: PlayerViewProps<Settings, Reply> & { onReadiness?: (ready: boolean) => void }) {
  const st = s.state,
    r = read(st.result),
    playing = r?.phase === "play",
    profile = (r?.settings ?? content).profile;
  const member = role === "member",
    eligible = !member && (!playing || r.seats.includes(pid));
  const sensor = profile === "sensor" && !member;
  const [enabled, setEnabled] = useState(false),
    [hint, setHint] = useState(""),
    [trial, setTrial] = useState(0);
  const ref = useRef(new Sensor()),
    capture = useRef<Capture | null>(null);
  const now = useServerNow(55, !!playing || enabled),
    ms = elapsed(s, now),
    time = playing ? moment(r, ms) : null;
  const saved = r && myAnswer ? replyOf(myAnswer.value, r) : null;
  const good = enabled && ref.current.fresh(performance.now());
  useEffect(() => {
    onReadiness?.(!sensor || good);
  }, [sensor, good, onReadiness]);
  const taking = !!playing && eligible && !saved;
  useEffect(() => {
    if (s.id !== "preview") void clock.sync().catch(() => undefined);
  }, [s.id]);
  useEffect(() => {
    if (!taking || !r || st.startedAt === null) {
      capture.current = null;
      return;
    }
    const a: Capture = { step: st.step, start: st.startedAt + prep, meter: new Attempt(timeline(r).stops, !sensor) };
    capture.current = a;
    const lost = () => {
      if (document.hidden) a.meter.interrupt(currentTime() - a.start);
    };
    const offline = () => a.meter.interrupt(currentTime() - a.start);
    lost();
    if (currentTime() > a.start + 300) a.meter.interrupt(0);
    document.addEventListener("visibilitychange", lost);
    window.addEventListener("offline", offline);
    return () => {
      document.removeEventListener("visibilitychange", lost);
      window.removeEventListener("offline", offline);
      capture.current = null;
    };
  }, [st.step, st.startedAt, taking, sensor, pid]);
  useEffect(() => {
    if (!sensor || !enabled) return;
    const meter = (ref.current = new Sensor());
    const listen = (e: DeviceMotionEvent) => {
      const active = meter.feed(e, performance.now()),
        a = capture.current;
      if (active !== null && a && !a.out) a.meter.feed(currentTime() - a.start, active);
    };
    window.addEventListener("devicemotion", listen);
    const t = setTimeout(() => {
      if (!meter.ready)
        setHint(
          "Проверьте разрешение на движение и держите телефон спокойно. При необходимости выберите кнопку для всех.",
        );
    }, 4200);
    return () => {
      clearTimeout(t);
      window.removeEventListener("devicemotion", listen);
    };
  }, [enabled, sensor]);
  async function enable() {
    try {
      if (!window.isSecureContext || typeof DeviceMotionEvent === "undefined") throw Error();
      const api = DeviceMotionEvent as MotionApi;
      if (api.requestPermission && (await api.requestPermission()) !== "granted") throw Error();
      setHint("");
      setEnabled(true);
    } catch {
      setHint("Нет доступа к движению. Откройте страницу в Safari по HTTPS или выберите режим с кнопкой.");
    }
  }
  const done = time?.mode === "done",
    stop = time?.mode === "react" || time?.mode === "hold";
  const [sent, setSent] = useState(-1);
  useEffect(() => {
    const a = capture.current;
    if (
      !a ||
      !done ||
      !taking ||
      sending ||
      myAnswer === undefined ||
      a.step !== st.step ||
      a.out ||
      !time ||
      ms > time.duration + 4100
    )
      return;
    a.out = { profile, marks: a.meter.marks() };
    setSent(st.step);
    onAnswer(a.out);
  }, [now, done, taking, sending, myAnswer, st.step, profile, onAnswer]);
  function tap() {
    const a = capture.current;
    if (a && !a.out) a.meter.feed(currentTime() - a.start, true);
    setTrial((x) => x + 1);
  }
  const warning = sensor && !good;
  const quiet = !r || r.phase === "pause";
  return (
    <div
      className={"jr-ice ice-player" + (stop ? " ice-stop" : "")}
      data-mode={time?.mode ?? r?.phase ?? "idle"}
      data-slot={time?.at}
    >
      <div className="ice-line">
        <b>{member ? "Команда" : role === "captain" ? "Капитан" : "Игрок"}</b>
        <span>{profile === "tap" ? "Кнопка" : "Датчик"}</span>
      </div>
      {member ? (
        <>
          <h2>Отвечает капитан</h2>
          <p>Двигайтесь вместе с ним и замрите по сигналу.</p>
        </>
      ) : !eligible ? (
        <h2>Ждите следующий раунд</h2>
      ) : r?.phase === "score" ? (
        marksText(r, pid)
      ) : done ? (
        <>
          <h2>
            {saved
              ? saved.marks.includes("lost")
                ? "Нужен повтор"
                : "Ответ принят"
              : sending
                ? "Отправляем…"
                : "Финиш!"}
          </h2>
          <p>Дождитесь ведущего</p>
          {sent === st.step && !sending && !saved && ms < time.duration + 4100 && (
            <button
              onClick={() => {
                if (capture.current?.out) onAnswer(capture.current.out);
              }}
            >
              Отправить ещё раз
            </button>
          )}
        </>
      ) : (
        <>
          <div className="ice-meter" aria-hidden="true">
            {Array.from({ length: 17 }, (_, i) => (
              <b
                key={i}
                style={{
                  height:
                    (stop
                      ? 18
                      : 22 +
                        Math.abs(Math.sin(i * 0.65 + (time?.music ?? trial * 90) / 180)) *
                          65 *
                          (i % 3 === 0 ? 0.73 : 1)) + "%",
                }}
              />
            ))}
          </div>
          <h2>
            {quiet ? (r ? "Пауза" : "Готовы?") : time?.mode === "ready" ? "На старт" : stop ? "СТОП" : "Двигайся!"}
          </h2>
          <p>
            {quiet
              ? sensor
                ? "Разрешите движение. Подержите телефон спокойно одну секунду для калибровки."
                : "Нажимайте в такт музыке. После сигнала уберите палец."
              : stop
                ? "Замри на месте"
                : sensor
                  ? "Двигай рукой с телефоном"
                  : "Нажимай на кнопку в такт"}
          </p>
          {sensor ? (
            <>
              <b role="status">
                {good
                  ? ref.current.level >= ref.current.limit
                    ? "Есть движение"
                    : "Датчик готов"
                  : enabled
                    ? hint || (ref.current.ready ? "Сигнал потерян" : "Калибровка…")
                    : hint || "Нужен доступ к движению"}
              </b>
              {!enabled && (
                <button className="ice-primary" onClick={() => void enable()}>
                  Включить датчик
                </button>
              )}
              {quiet && enabled && (
                <button
                  onClick={() => {
                    setEnabled(false);
                    setHint("");
                  }}
                >
                  Отключить датчик
                </button>
              )}
              {warning && playing && <small>Остановка без данных потребует повтора.</small>}
            </>
          ) : (
            <button
              className="ice-tap"
              onClick={tap}
              type="button"
              onKeyDown={(e) => {
                if (e.repeat) e.preventDefault();
              }}
            >
              Я двигаюсь <span>{trial || "♪"}</span>
            </button>
          )}
          {quiet && <small>Проба без очков</small>}
        </>
      )}
    </div>
  );
}
