import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Reaction, emotions, type Mood } from "../../src/mechanics/freeze/Reaction";
import { Wall, Figure } from "./art";
import type { Hero } from "./types";
import { wallNames, wallTime } from "./walls";
import "./style.css";
import "./look.css";
const cast = ["joy", "iskra"] as const;
const names = { joy: "Джой", iskra: "Искра" };
const sayings = ["Лови ритм!", "Ой!", "Получилось!", "Чуть-чуть…", "Ещё раз!"];
const captions = ["Перед стартом", "Внезапная остановка", "Победа", "Промах", "Вторая попытка"];
const ordinal = (i: number) => String(i + 1).padStart(2, "0");
const initial = new URLSearchParams(location.search);
const moodIds: Mood[] = [0, 1, 2, 3, 4];

function Portrait({ hero, mood, still = false }: { hero: Hero; mood: Mood; still?: boolean }) {
  return (
    <div className={"portrait " + hero}>
      <i />
      <i />
      <i />
      <Reaction hero={hero} mood={mood} still={still} />
    </div>
  );
}
function Faces() {
  const [active, change] = useState<Mood>(2);
  const [replay, restart] = useState(0);
  function pick(m: Mood) {
    change(m);
    restart((x) => x + 1);
  }
  return (
    <>
      <div className="look-heading">
        <div>
          <small>ДЖОЙ И ИСКРА</small>
          <h1>Эмоции героинь</h1>
        </div>
        <button className="again" onClick={() => pick(active)}>
          ↻ Повторить
        </button>
      </div>
      <div className="portrait-pair" key={replay}>
        {cast.map((h) => (
          <article key={h}>
            <Portrait hero={h} mood={active} />
            <b>{names[h]}</b>
          </article>
        ))}
      </div>
      <div className="saying" aria-live="polite">
        <strong>{sayings[active]}</strong>
        <span>{emotions[active]}</span>
      </div>
      <div className="mood-list">
        {moodIds.map((m) => (
          <button key={m} aria-pressed={active === m} onClick={() => pick(m)}>
            {captions[m]}
          </button>
        ))}
      </div>
      <details className="all-moods">
        <summary>Все эмоции рядом</summary>
        <div className="mood-grid">
          {moodIds.map((m) => (
            <article key={m}>
              <b>{emotions[m]}</b>
              {cast.map((h) => (
                <Portrait key={h} hero={h} mood={m} still />
              ))}
            </article>
          ))}
        </div>
      </details>
    </>
  );
}
function Walls() {
  const [hero, choose] = useState<Hero>(initial.get("hero") === "iskra" ? "iskra" : "joy");
  const [id, wall] = useState(Math.max(0, Math.min(19, Math.trunc(Number(initial.get("wall")) || 13) - 1)));
  const [picked, select] = useState<number | undefined>(undefined);
  const [round, next] = useState(0);
  const left = (id + 6) % 20,
    right = (id + 11) % 20;
  const options = [left, id, right];
  const status = picked === undefined ? "wait" : picked === id ? "win" : "miss";
  function respond(pick?: number) {
    select(pick);
    next((x) => x + 1);
  }
  function switchTo(i: number) {
    wall((i + 20) % 20);
    respond();
  }
  return (
    <>
      <div className="look-heading">
        <div>
          <small>ПРОЙДИ СКВОЗЬ СТЕНУ</small>
          <h1>Стена {ordinal(id)} из 20</h1>
        </div>
        <div className="choose">
          {cast.map((h) => (
            <button
              key={h}
              aria-pressed={hero === h}
              onClick={() => {
                choose(h);
                respond();
              }}
            >
              {names[h]}
            </button>
          ))}
        </div>
      </div>
      <div className="pick-wall">
        <button aria-label="Предыдущая стена" onClick={() => switchTo(id - 1)}>
          ←
        </button>
        <select aria-label="Выберите стену" value={id} onChange={(e) => switchTo(Number(e.target.value))}>
          {wallNames.map((name, i) => (
            <option key={i} value={i}>
              {ordinal(i)} · {name} · {wallTime(i)} с
            </option>
          ))}
        </select>
        <button aria-label="Следующая стена" onClick={() => switchTo(id + 1)}>
          →
        </button>
      </div>
      <div className="look-game">
        <div className="look-scene">
          <div className="look-caption">
            <span>{names[hero]}</span>
            <b>Большой экран</b>
          </div>
          <div className="look-stage">
            <Wall
              hero={hero}
              progress={status === "wait" ? 0.48 : 1}
              target={id}
              example
              choice={picked === undefined ? undefined : id}
            />
            {status === "wait" && (
              <div className="clock">
                <span>До стены</span>
                <b>{wallTime(id)} с</b>
              </div>
            )}
          </div>
          <h2>{status === "wait" ? "Подберите позу" : "Верная поза · " + wallNames[id]}</h2>
        </div>
        <div className="controller">
          <div className="look-caption">
            <span>Телефон игрока</span>
            <b>{status === "wait" ? "Выбор позы" : status === "win" ? "+100 баллов" : "Промах"}</b>
          </div>
          {status === "wait" ? (
            <>
              <div className="options">
                {options.map((n, k) => (
                  <button key={n} aria-label={"Поза " + (k + 1)} onClick={() => respond(n)}>
                    <Figure hero={hero} n={n} />
                    {["←", "↑", "→"][k]}
                  </button>
                ))}
              </div>
              <p>Нажмите на позу, чтобы увидеть результат.</p>
            </>
          ) : (
            <div key={round} className="personal">
              <div className="mini-stage">
                <Wall hero={hero} target={id} progress={1} choice={picked} />
              </div>
              <div className="mini-face">
                <Reaction hero={hero} mood={status === "win" ? 2 : 3} recover={status === "miss"} />
              </div>
              <p>{status === "win" ? "Получилось! Поза совпала." : "Красным показано, что задело стену."}</p>
            </div>
          )}
          <div className="look-states">
            <button aria-pressed={status === "wait"} onClick={() => respond()}>
              До стены
            </button>
            <button aria-pressed={status === "win"} onClick={() => respond(id)}>
              Проход
            </button>
            <button aria-pressed={status === "miss"} onClick={() => respond(left)}>
              Промах
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
function Look() {
  const [walls, show] = useState(location.hash === "#walls");
  useEffect(() => {
    const changed = () => show(location.hash === "#walls");
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return (
    <main className="look">
      <header>
        <strong className="brand">
          <i />
          <i />
          <i />
          JoyRest <em>Play</em>
        </strong>
        <nav>
          <a href="#faces" aria-current={!walls}>
            Эмоции
          </a>
          <a href="#walls" aria-current={walls}>
            Стены
          </a>
        </nav>
      </header>
      {walls ? <Walls /> : <Faces />}
      <footer>
        Макет для просмотра{" "}
        <a href={"https://test.games.joy-rest.ru/motion/" + (walls ? "wall" : "freeze")}>Открыть игру →</a>
      </footer>
    </main>
  );
}
document.documentElement.dataset.game = "wall";
createRoot(document.getElementById("room")!).render(<Look />);
