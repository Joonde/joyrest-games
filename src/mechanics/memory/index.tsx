import { useEffect, useRef, useState } from "react";
import { scoringParticipants } from "../../core/leaderboard";
import { awardNow, podiumNext, podiumDone } from "../../core/podium";
import { resultKey } from "../../core/session";
import { useServerNow } from "../../components/live/useServerNow";
import type { SessionChange } from "../../data/types";
import type { EditorProps, HostControlsProps, Mechanic } from "../types";
import {
  begin,
  evaluate,
  finish,
  openAnswer,
  parse,
  pause,
  preview,
  read,
  showMs,
  type Settings,
  type Reply,
} from "./logic";
import { Player, Screen } from "./views";
export function Editor({
  content: c,
  onChange,
  editable,
}: Pick<EditorProps<Settings>, "content" | "onChange" | "editable">) {
  return (
    <div className="jr-mem jr-mem-editor">
      <label>
        Управление
        <select disabled={!editable} value={c.profile} onChange={(e) => onChange(parse({ ...c, profile: e.target.value }))}>
          <option value="tilt">Наклоны телефона</option>
          <option value="tap">Кнопки</option>
        </select>
      </label>
      {(
        [
          ["rounds", "Раунды", [3, 4, 5, 6, 7, 8, 9]],
          ["price", "Баллы за раунд", [50, 100, 150, 200, 300, 500, 1000]],
          ["pace", "Показ жеста, мс", [750, 1000, 1300, 1600, 2000, 2500]],
          ["seconds", "Секунд на ответ за шаг", [2, 3, 4, 5, 6]],
        ] as const
      ).map(([field, label, choices]) => (
        <label key={field}>
          {label}
          <select
            disabled={!editable}
            value={c[field]}
            onChange={(e) => onChange(parse({ ...c, [field]: Number(e.target.value) }))}
          >
            {Array.from(new Set<number>([...choices, c[field]]))
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n}>{n}</option>
              ))}
          </select>
        </label>
      ))}
      <p>
        Длина растёт от трёх до пяти жестов. За точное совпадение всех шагов можно получить {c.rounds * c.price} баллов за
        игру.
      </p>
    </div>
  );
}
export function Host({ session: s, content, participants, answers, control, rehearsal }: HostControlsProps<Settings>) {
  const st = s.state,
    r = read(st.result),
    phase = r?.phase;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    sent = useRef(-1);
  const now = useServerNow(80, phase === "show" || phase === "play");
  const count = scoringParticipants(participants, s.playMode).length;
  const rows = r && phase === "play" ? evaluate(r, st.step, answers) : (r?.rows ?? []);
  const elapsed = now - (st.startedAt ?? now);
  const done = r && phase === "score" && r.number >= content.rounds;
  const podium = st.stage === "podium";
  const canOpen = !podium && r && phase === "show" && elapsed >= showMs(r);
  useEffect(() => setError(""), [st.step, st.stage]);
  const actions = async (fn: () => SessionChange | Promise<SessionChange>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await control.apply(await fn());
    } catch (e) {
      setError(
        e instanceof Error && e.message.startsWith("Есть потеря")
          ? e.message
          : "Не удалось обновить раунд. Проверьте сеть и состояние пульта.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    if (canOpen && !busy && sent.current !== st.step) {
      sent.current = st.step;
      void actions(() => openAnswer(s));
    }
  }, [canOpen, busy, st.step]);
  const award = (change: SessionChange) => ({
    ...change,
    expect: { phase: st.phase, step: st.step, stage: st.stage, result: resultKey(st.result) },
  });
  const fake = () =>
    r
      ? r.seats.map((pid, i) => ({
          id: pid,
          pid,
          step: st.step,
          uid: pid,
          submittedAt: now,
          value: { profile: r.settings.profile, interrupted: false, moves: r.pattern.map((d, j) => (j < i ? null : d)) },
        }))
      : [];
  return (
    <div className="jr-mem jr-mem-host">
      <div className="jr-mem-top">
        <span>Запомни движение</span>
        <b>
          {r?.number ?? 0} / {content.rounds}
        </b>
      </div>
      <p>
        {content.profile === "tap" ? "Кнопки" : "Датчики телефона"} · {content.price} баллов · {content.seconds} с на шаг
      </p>
      {podium ? (
        <>
          <h3>Награждение</h3>
          {!podiumDone(s) ? (
            <button type="button" disabled={busy} onClick={() => void actions(() => award(podiumNext(s)))}>
              Открыть следующее место
            </button>
          ) : (
            <button type="button" onClick={() => control.requestFinish()}>
              Завершить игру
            </button>
          )}
        </>
      ) : (
        <>
          {(!r || phase === "pause") && (
            <p>{count ? "Участников в игре — " + count + ". Проверьте управление." : "Ждём участников"}</p>
          )}
          {phase === "show" && (
            <p>{canOpen ? "Открываем приём ответов…" : "Смотрите на экран. Приём ответов откроется автоматически."}</p>
          )}
          {canOpen && error && (
            <button type="button" onClick={() => void actions(() => openAnswer(s))}>
              Открыть ответы
            </button>
          )}
          {(phase === "score" || phase === "play") && (
            <div className="jr-mem-list">
              {rows.map((x) => (
                <div key={x.pid}>
                  <b>{s.leaderboard[x.pid]?.name ?? "Игрок"}</b>
                  <span>
                    {x.issue
                      ? answers.some((a) => a.step === st.step && a.pid === x.pid)
                        ? "Сбой • повтор"
                        : "Ожидаем"
                      : phase === "score"
                        ? x.hit + " из " + r!.pattern.length + " · +" + x.delta
                        : "Ответ принят"}
                  </span>
                </div>
              ))}
            </div>
          )}
          {phase === "play" && (
            <>
              <button
                type="button"
                className="jr-mem-primary"
                disabled={busy || (!rehearsal && rows.some((x) => x.issue))}
                onClick={() => void actions(async () => finish(s, rehearsal ? fake() : await control.freshAnswers(st.step)))}
              >
                {rehearsal ? "Пример зачёта" : "Зачесть раунд"}
              </button>
              {!rehearsal && rows.some((x) => x.issue) && elapsed > (st.timeLimit ?? 0) * 1000 && (
                <p>Нет полного набора ответов. Проверьте устройства и повторите раунд.</p>
              )}
            </>
          )}
          {(!r || phase === "score" || phase === "pause") && !done && (
            <button
              type="button"
              className="jr-mem-primary"
              disabled={busy || !count}
              onClick={() => void actions(() => begin(s, participants, content))}
            >
              {!r ? "Начать раунд" : phase === "pause" ? "Новая цепочка" : "Следующий раунд"}
            </button>
          )}
          {done && (
            <button
              type="button"
              disabled={busy}
              className="jr-mem-primary"
              onClick={() => void actions(() => award(awardNow(s)))}
            >
              Награждение
            </button>
          )}
          {r && phase !== "pause" && (
            <button type="button" disabled={busy} onClick={() => void actions(() => pause(s))}>
              {phase === "score" ? "Отменить зачёт и переиграть" : "Пауза и повтор"}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export const memory: Mechanic<Settings, Reply> = {
  id: "memory",
  title: "Запомни движение",
  supports: { solo: true, teams: true, noScreen: false },
  create: () => parse(),
  parse,
  mediaIds: () => [],
  Editor,
  HostControls: Host,
  ScreenView: Screen,
  PlayerView: Player,
  steps: (c) => Array.from({ length: c.rounds }, (_, i) => ({ id: "memory-" + i, answerable: true })),
  score: (_, answers, { state }) => {
    const r = read(state.result);
    return r
      ? evaluate(r, state.step, answers)
          .filter((row) => !row.issue)
          .map(({ pid, delta }) => ({ pid, delta }))
      : [];
  },
  validate: () => [],
  preview: { driver: preview, teams: 3 },
};
