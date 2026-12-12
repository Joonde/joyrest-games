import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import { Screen, Player } from "../src/mechanics/memory/views";
import { Host, Editor } from "../src/mechanics/memory";
import { accepts, parse, read, slotAt, type Reply } from "../src/mechanics/memory/logic";
import { applyChange, meetsExpect, startState } from "../src/core/session";
import { previewParticipants } from "../src/mechanics/preview";
import type { Session, Answer, SessionChange } from "../src/data/types";
import "./lab.css";
const { participants, phones } = previewParticipants("solo", 1);
const mine = phones[0]!;
const initial = (): Session => ({
  id: "personal",
  code: "",
  hostId: "local",
  gameId: null,
  gameTitle: "Запомни движение",
  mechanic: "memory",
  gameSnapshot: null,
  themeId: "joyrest",
  playMode: "solo",
  screenMode: "laptop",
  state: startState(),
  leaderboard: {},
  createdAt: null,
});
let ctx: AudioContext | undefined;
function tone(note: number) {
  if (!ctx || ctx.state !== "running") return;
  const osc = ctx.createOscillator(),
    g = ctx.createGain(),
    now = ctx.currentTime;
  osc.frequency.value = note;
  osc.type = "sine";
  g.gain.setValueAtTime(0.001, now);
  g.gain.exponentialRampToValueAtTime(0.085, now + 0.017);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.22);
}
function App() {
  const [s, setS] = useState<Session>(initial),
    [c, setC] = useState(parse({ profile: location.hash === "#tilt" ? "tilt" : "tap" })),
    [answers, setAnswers] = useState<Answer[]>([]),
    [finished, setEnd] = useState(false),
    [audio, setAudio] = useState(true),
    [version, setVersion] = useState(0);
  const ref = useRef<HTMLDialogElement>(null),
    confirm = useRef<HTMLDialogElement>(null);
  const st = s.state,
    r = read(st.result),
    score = s.leaderboard[mine.pid]?.score ?? 0;
  const changed = (change: SessionChange) =>
    setS((s) => (meetsExpect(s.state, change.expect) ? applyChange(s, change, Date.now()) : s));
  const podium = st.stage === "podium";
  const own = answers.find((x) => x.step === st.step);
  const control = {
    apply: async (change: SessionChange) => changed(change),
    freshAnswers: async (step: number) => answers.filter((a) => a.step === step),
    clearAnswers: async () => {},
    requestFinish: () => setEnd(true),
  };
  const respond = (value: Reply) => {
    if (!accepts(st, mine.pid, value, Date.now())) return;
    setAnswers((list) =>
      list.some((a) => a.step === st.step)
        ? list
        : [...list, { id: String(st.step), uid: mine.pid, pid: mine.pid, step: st.step, submittedAt: Date.now(), value }],
    );
  };
  function reset() {
    setS(initial());
    setAnswers([]);
    setEnd(false);
    setVersion((v) => v + 1);
    confirm.current?.close();
  }
  useEffect(() => {
    if (!r || !audio) return;
    if (r.phase === "score") {
      tone(660);
      const end = setTimeout(() => tone(880), 130);
      return () => clearTimeout(end);
    }
    if (r.phase !== "show" && r.phase !== "play") return;
    let previous = -1;
    const tick = setInterval(() => {
      const slot = slotAt(r, Date.now() - (st.startedAt ?? Date.now()));
      if (slot !== previous && slot >= 0 && slot < r.pattern.length) {
        tone(r.phase === "show" ? 400 + slot * 80 : 780);
        previous = slot;
      }
    }, 50);
    return () => clearInterval(tick);
  }, [st.step, st.stage, audio]);
  return (
    <main
      onClickCapture={() => {
        if (window.AudioContext) {
          ctx ??= new AudioContext();
          if (ctx.state === "suspended") void ctx.resume();
        }
      }}
    >
      <header>
        <div className="lab-brand">
          <b />
          <span />
          JoyRest <i>Play</i>
        </div>
        <div className="lab-menu">
          <button className="quiet" type="button" onClick={() => setAudio(!audio)}>
            {audio ? "Звук вкл." : "Без звука"}
          </button>
          {r ? (
            <button id="restart" className="quiet" onClick={() => confirm.current?.showModal()}>
              Заново
            </button>
          ) : (
            <button className="quiet" id="settings" onClick={() => ref.current?.showModal()}>
              Настройки
            </button>
          )}
        </div>
      </header>
      <section className="stripe">
        <div>
          <b>Личная игра</b>
          <span> / </span>
          <span>
            {c.rounds} {c.rounds < 5 ? "раунда" : "раундов"} · до {c.rounds * c.price} баллов
          </span>
        </div>
        <div className="mode">
          {!r ? (
            <>
              <button disabled={c.profile === "tap"} onClick={() => setC({ ...c, profile: "tap" })}>
                Кнопки
              </button>
              <button disabled={c.profile === "tilt"} onClick={() => setC({ ...c, profile: "tilt" })}>
                Наклоны
              </button>
            </>
          ) : (
            <strong>
              {score} <small>баллов</small>
            </strong>
          )}
        </div>
      </section>
      {finished || podium ? (
        <section className="last">
          <div className="award">★</div>
          <h1>
            {score} из {c.price * c.rounds}
          </h1>
          <p>{score === c.price * c.rounds ? "Всё верно. Идеальная серия!" : "Все цепочки пройдены"}</p>
          <button id="again" onClick={reset}>
            Сыграть ещё раз
          </button>
        </section>
      ) : (
        <div className="lab-grid" key={version}>
          <div className="board">
            <Screen session={s} content={c} />
          </div>
          <div className="person">
            <Player
              session={s}
              content={c}
              pid={mine.pid}
              role="player"
              participant={mine.participant}
              sending={false}
              myAnswer={own ?? null}
              onAnswer={respond}
            />
          </div>
          <div className="commands">
            <Host
              content={c}
              session={s}
              participants={participants}
              answers={answers}
              control={control}
              rehearsal={false}
            />
          </div>
        </div>
      )}
      <footer>
        <span className="green">●</span>{" "}
        {c.profile === "tap"
          ? "Нажимайте по одной стрелке на каждом шаге."
          : "Держите телефон вертикально экраном к себе. После жеста верните его в центр."}
        　<span>Результат остаётся на этом устройстве до перезапуска.</span>
      </footer>
      <dialog ref={ref}>
        <h2>Параметры игры</h2>
        <Editor content={c} editable onChange={setC} />
        <button className="yes" onClick={() => ref.current?.close()}>
          Готово
        </button>
      </dialog>
      <dialog ref={confirm}>
        <h2>Начать сначала?</h2>
        <p>Текущая игра и её очки будут сброшены.</p>
        <div className="lab-menu">
          <button className="quiet" onClick={() => confirm.current?.close()}>
            Продолжить
          </button>
          <button className="yes" onClick={reset}>
            Новая игра
          </button>
        </div>
      </dialog>
    </main>
  );
}
createRoot(document.getElementById("room")!).render(<App />);
