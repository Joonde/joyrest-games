import { createRoot } from "react-dom/client";
import { useRef, useState } from "react";
import { Screen, Player } from "../src/mechanics/freeze/views";
import { Host, Editor } from "../src/mechanics/freeze";
import { heroes, accepts, parse, read, type Reply } from "../src/mechanics/freeze/logic";
import { applyChange, meetsExpect, startState } from "../src/core/session";
import { previewParticipants } from "../src/mechanics/preview";
import type { Session, Answer, SessionChange } from "../src/data/types";
import "./lab.css";
import "./freeze-lab.css";
const { participants, phones } = previewParticipants("solo", 1);
const mine = phones[0]!;
const initial = (): Session => ({
  id: "personal",
  code: "",
  hostId: "local",
  gameId: null,
  gameTitle: "Замри!",
  mechanic: "freeze",
  gameSnapshot: null,
  themeId: "joyrest",
  playMode: "solo",
  screenMode: "laptop",
  state: startState(),
  leaderboard: {},
  createdAt: null,
});
function App() {
  const [s, setS] = useState<Session>(initial),
    [c, setC] = useState(() =>
      parse({
        hero: new URLSearchParams(location.search).get("hero") ?? "iskra",
        dance: new URLSearchParams(location.search).get("mode") !== "classic",
        profile: location.hash === "#tap" ? "tap" : "sensor",
      }),
    ),
    [answers, setAnswers] = useState<Answer[]>([]),
    [finished, setEnd] = useState(false),
    [calibrated, setCalibrated] = useState(false),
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
        : [
            ...list,
            { id: String(st.step), uid: mine.pid, pid: mine.pid, step: st.step, submittedAt: Date.now(), value },
          ],
    );
  };
  function reset() {
    setS(initial());
    setAnswers([]);
    setEnd(false);
    setCalibrated(false);
    setVersion((v) => v + 1);
    confirm.current?.close();
  }
  return (
    <main className="freeze-lab">
      <header>
        <div className="lab-brand">
          <b />
          <span />
          JoyRest <i>Play</i>
        </div>
        <div className="lab-menu">
          <a className="quiet" href="/motion">
            К играм
          </a>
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
          {r ? (
            <b>{heroes[c.hero]}</b>
          ) : (
            <select
              className="lab-hero"
              aria-label="Персонаж"
              value={c.hero}
              onChange={(e) => setC(parse({ ...c, hero: e.target.value, dance: c.hero === "neon" || !!c.dance }))}
            >
              {Object.entries(heroes).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          )}
          <span> / </span>
          <span>
            {c.rounds} {c.rounds === 1 ? "раунд" : c.rounds < 5 ? "раунда" : "раундов"} · до {c.rounds * c.price} баллов
          </span>
        </div>
        <div className="mode">
          {!r ? (
            <>
              <button disabled={c.profile === "sensor"} onClick={() => setC({ ...c, profile: "sensor" })}>
                Датчик
              </button>
              <button disabled={c.profile === "tap"} onClick={() => setC({ ...c, profile: "tap" })}>
                Кнопка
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
          <p>{score === c.price * c.rounds ? "Всё верно. Идеальная серия!" : "Все треки пройдены"}</p>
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
              onReadiness={setCalibrated}
              onAnswer={respond}
            />
          </div>
          <div className="commands">
            <Host
              content={c}
              session={s}
              participants={participants}
              answers={answers}
              canStart={c.profile === "tap" || calibrated}
              control={control}
              rehearsal={false}
            />
          </div>
        </div>
      )}
      <footer>
        <span className="green">●</span>{" "}
        {c.profile === "tap"
          ? "Нажимайте в такт. По сигналу «СТОП» уберите палец."
          : "Игра измеряет движение телефона. Держите его крепко и двигайте рукой плавно."}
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
