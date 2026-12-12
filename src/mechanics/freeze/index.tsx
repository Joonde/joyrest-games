import { useRef, useState } from "react";
import { scoringParticipants } from "../../core/leaderboard";
import { awardNow, podiumNext, podiumDone } from "../../core/podium";
import { resultKey } from "../../core/session";
import { useServerNow } from "../../components/live/useServerNow";
import type { SessionChange } from "../../data/types";
import type { EditorProps, HostControlsProps, Mechanic } from "../types";
import { clock } from "../../data";
import {
  begin,
  heroes,
  evaluate,
  finish,
  parse,
  pause,
  preview,
  read,
  retryLost,
  sample,
  total,
  clips,
  dances,
  clipFor,
  missing,
  labels,
  timeline,
  type Settings,
  type Reply,
} from "./logic";
import { Player, Screen } from "./views";
export function Editor({
  content: c,
  onChange,
  editable,
}: Pick<EditorProps<Settings>, "content" | "onChange" | "editable">) {
  const track = clipFor(c);
  const list = c.dance ? dances : clips;
  return (
    <div className="jr-ice ice-editor">
      <label>
        Управление
        <select
          disabled={!editable}
          value={c.profile}
          onChange={(e) => onChange(parse({ ...c, profile: e.target.value }))}
        >
          <option value="sensor">Датчик движения</option>
          <option value="tap">Кнопка в ритм</option>
        </select>
      </label>
      <label>
        Первый трек
        <select
          disabled={!editable}
          value={c.first}
          onChange={(e) => onChange({ ...c, first: Number(e.target.value) })}
        >
          {list.map((t, i) => (
            <option key={t.id} value={i}>
              {t.id} · {t.name} · {t.duration} с
            </option>
          ))}
        </select>
      </label>
      <label>
        Раунды
        <select
          disabled={!editable}
          value={c.rounds}
          onChange={(e) => onChange({ ...c, rounds: Number(e.target.value) })}
        >
          {clips.map((_, i) => (
            <option key={i}>{i + 1}</option>
          ))}
        </select>
      </label>
      <label>
        Баллы за раунд
        <select
          disabled={!editable}
          value={c.price}
          onChange={(e) => onChange({ ...c, price: Number(e.target.value) })}
        >
          {Array.from(new Set([50, 100, 150, 200, 300, 500, 1000, c.price])).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      </label>
      <label>
        Персонаж
        <select
          disabled={!editable}
          value={c.hero ?? "neon"}
          onChange={(e) => onChange(parse({ ...c, hero: e.target.value }))}
        >
          {Object.entries(heroes).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {c.hero !== "neon" && (
        <label>
          Программа
          <select
            disabled={!editable}
            value={c.dance ? "dance" : "classic"}
            onChange={(e) => onChange(parse({ ...c, dance: e.target.value === "dance" }))}
          >
            <option value="dance">Танцевальные серии</option>
            <option value="classic">Классика</option>
          </select>
        </label>
      )}
      <p>
        {c.dance
          ? "Повторяйте движения за героиней. Время остановок заранее не показываем."
          : "Остановки первого трека на отметках " + track.stops.join(" · ") + " с."}{" "}
        После сигнала даём 0,5 с на реакцию, затем 1,5 с проверяем телефон. Каждый раунд открывает следующий трек.
      </p>
    </div>
  );
}
export function Host({
  session: s,
  content,
  participants,
  answers,
  control,
  rehearsal,
  canStart = true,
}: HostControlsProps<Settings> & { canStart?: boolean }) {
  const st = s.state,
    r = read(st.result),
    playing = r?.phase === "play",
    scored = r?.phase === "score",
    podium = st.stage === "podium";
  const count = scoringParticipants(participants, s.playMode).length;
  const now = useServerNow(120, !!playing),
    elapsed = now - (st.startedAt ?? now);
  const ended = r && playing && elapsed >= total(r);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  const act = async (fn: () => SessionChange | Promise<SessionChange>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await control.apply(await fn());
    } catch {
      setError("Проверьте ответы и связь. Повторите действие на пульте.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const example = r
    ? r.seats.map((pid, i) => ({ id: pid, pid, step: st.step, uid: pid, submittedAt: now, value: sample(r, i) }))
    : [];
  const rows = r && playing ? evaluate(r, st.step, rehearsal ? example : answers) : (r?.rows ?? []);
  const lost = missing(rows),
    track = clipFor(r?.settings ?? content, r?.number);
  const award = (change: SessionChange) => ({
    ...change,
    expect: { phase: st.phase, step: st.step, stage: st.stage, result: resultKey(st.result) },
  });
  const run = () => void act(() => begin(s, participants, content));
  return (
    <div className="jr-ice ice-host">
      <div className="ice-line">
        <b>Замри!</b>
        <span>
          {track.id} · {track.name} · {r ? timeline(r).duration / 1000 : track.duration} с
        </span>
      </div>
      {podium ? (
        <>
          {!podiumDone(s) ? (
            <button disabled={busy} onClick={() => void act(() => award(podiumNext(s)))}>
              Открыть следующее место
            </button>
          ) : (
            <button onClick={() => control.requestFinish()}>Завершить игру</button>
          )}
        </>
      ) : (
        <>
          {(!r || r.phase === "pause") && (
            <>
              <p>
                {count ? "Участников в игре — " + count : "Ждём участников"}.{" "}
                {content.profile === "sensor" ? "Проверьте калибровку телефонов." : "Нажимайте в такт."} Включите звук
                на экране зала.
              </p>
              <button className="ice-primary" disabled={busy || !count || !canStart} onClick={run}>
                {r ? "Повторить раунд" : "Начать раунд"}
              </button>
            </>
          )}
          {r && playing && !ended && (
            <p>
              До итогов {Math.ceil((total(r) - elapsed) / 1000)} с
              {r.settings.dance
                ? " · Следите за музыкой"
                : " · сигналы на " +
                  timeline(r)
                    .stops.map((t) => t / 1000)
                    .join(" · ") +
                  " с"}
            </p>
          )}
          {r && (scored || ended) && (
            <>
              <div className="ice-log">
                {rows.map((x) => (
                  <div key={x.pid}>
                    <b>{s.leaderboard[x.pid]?.name ?? "Игрок"}</b>{" "}
                    {x.marks.includes("lost") ? "Нужен повтор" : x.hit + " из " + x.marks.length + " · +" + x.delta}
                    <small>{x.marks.map((v, i) => track.stops[i] + " с · " + labels[v]).join(" / ")}</small>
                  </div>
                ))}
              </div>
              {ended &&
                (lost.length ? (
                  <>
                    <p>
                      Нет данных. Повторяем для всех только остановки № {lost.map((i) => i + 1).join(", ")}. Остальные
                      результаты сохранены.
                    </p>
                    <button
                      className="ice-primary"
                      disabled={busy || elapsed < total(r) + 5000}
                      onClick={() =>
                        void act(async () =>
                          retryLost(s, await control.freshAnswers(st.step), Date.now() + clock.offset()),
                        )
                      }
                    >
                      {elapsed < total(r) + 5000 ? "Ждём ответы…" : "Повторить пропущенные"}
                    </button>
                  </>
                ) : (
                  <button
                    disabled={busy}
                    className="ice-primary"
                    onClick={() =>
                      void act(async () => finish(s, rehearsal ? example : await control.freshAnswers(st.step)))
                    }
                  >
                    {rehearsal ? "Пример зачёта" : "Зачесть раунд"}
                  </button>
                ))}
              {scored &&
                (r.number < content.rounds ? (
                  <button className="ice-primary" disabled={busy || !canStart} onClick={run}>
                    Следующий раунд
                  </button>
                ) : (
                  <button className="ice-primary" disabled={busy} onClick={() => void act(() => award(awardNow(s)))}>
                    Награждение
                  </button>
                ))}
            </>
          )}
          {r && r.phase !== "pause" && (
            <button disabled={busy} onClick={() => void act(() => pause(s))}>
              {scored ? "Отменить зачёт и переиграть" : "Пауза и повтор"}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export const freeze: Mechanic<Settings, Reply> = {
  id: "freeze",
  title: "Замри!",
  supports: { solo: true, teams: true, noScreen: false },
  ownAward: true,
  ownMusic: true,
  takesAudio: (s) => read(s.state.result)?.phase === "play",
  create: () => parse({ hero: "iskra", dance: true }),
  parse,
  mediaIds: () => [],
  Editor,
  HostControls: Host,
  ScreenView: Screen,
  PlayerView: Player,
  steps: (c) => Array.from({ length: c.rounds }, (_, i) => ({ id: "freeze-" + i, answerable: true })),
  score: (_, answers, { state }) => {
    const r = read(state.result);
    if (!r) return [];
    const rows = evaluate(r, state.step, answers);
    return missing(rows).length ? [] : rows.map(({ pid, delta }) => ({ pid, delta }));
  },
  validate: () => [],
  preview: { driver: preview, teams: 3 },
};
