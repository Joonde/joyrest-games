import { useState, type FormEvent } from "react";
import { MediaImage } from "../../components/media/MediaImage";
import { buzzPhone, EMPTY_BUZZ } from "../../core/buzz";
import type { Session } from "../../data/types";
import { orderShown } from "../quiz/logic";
import { LIMITS, type RouletteTask } from "./content";
import type { RouletteResult } from "./logic";
import { multipleChoice, type TaskAnswer } from "./tasks";

export function TaskAnswerForm({ task, result, session, teams, team, open, answer, sending, images, send }: {
  task: RouletteTask;
  result: RouletteResult;
  session: Session;
  teams: string[];
  team: string;
  open: boolean;
  answer: { value: unknown } | null | undefined;
  sending: boolean;
  images: boolean;
  send: (value: TaskAnswer) => void;
}) {
  const [picked, setPicked] = useState<number[]>([]);
  const [written, setWritten] = useState("");
  const [pictures, setPictures] = useState(() => task.pictures.map(() => ""));
  const [order, setOrder] = useState(() => orderShown(task));
  const disabled = !open || sending || answer !== null;

  if (task.kind === "buzz") {
    const buzz = buzzPhone(result.buzz ?? EMPTY_BUZZ, team, Boolean(answer), open);
    const status = { press: "Нажмите первым", queued: "Вы в очереди", turn: "Ваше слово", out: "Попытка использована",
      won: "Верно", lost: "Ход завершён", closed: "Приём нажатий закрыт" };
    return (
      <div className="stack stack--tight">
        <p role="status">{status[buzz.state]}</p>
        {buzz.state === "press" && <button className="btn btn--block" type="button" disabled={disabled} onClick={() => send({ buzz: true })}>Жми!</button>}
      </div>
    );
  }
  if (answer) return <p className="success" role="status">{sending ? "Отправляем…" : "Ответ принят"}</p>;
  if (answer === undefined) return <p className="muted" role="status">Проверяем ответ…</p>;

  const name = (id: string) => session.leaderboard[id]?.name ?? "Команда";
  if (task.kind === "battle") {
    const picking = result.choosingOpponent;
    const ids = picking ? teams.filter((id) => id !== team) : [result.turn?.team, result.opponent].filter((id): id is string => !!id);
    return <fieldset className="fr-reply" disabled={disabled}>
      <legend>{picking ? "Выберите соперника" : "За кого голосуете?"}</legend>
      {ids.map((id) => <button key={id} type="button" className="btn btn--secondary btn--block"
        onClick={() => send(picking ? { opponent: id } : { vote: id })}>{name(id)}</button>)}
    </fieldset>;
  }
  if (task.kind === "dance" || task.kind === "karaoke") {
    return <fieldset className="fr-reply" disabled={disabled}>
      <legend>Оцените выступление от 1 до 5</legend>
      <div className="fr-reply__rating">{[1, 2, 3, 4, 5].map((rate) => <button key={rate} type="button" className="btn btn--secondary"
        aria-label={`Оценка ${rate}`} onClick={() => send({ rate })}>{rate}</button>)}</div>
    </fieldset>;
  }
  if (task.kind === "choice" || task.kind === "speed") {
    const multiple = task.kind === "choice" && multipleChoice(task);
    return <fieldset className="fr-reply" disabled={disabled}>
      <legend>{multiple ? "Отметьте все верные варианты" : "Выберите ответ"}</legend>
      {task.options.map((option, i) => multiple
        ? <label className="choice" key={i}><input type="checkbox" checked={picked.includes(i)}
          onChange={() => setPicked((prev) => prev.includes(i) ? prev.filter((v) => v !== i) : [...prev, i])} />{option}</label>
        : <button type="button" className="btn btn--secondary btn--block" key={i} onClick={() => send(i)}>{option}</button>)}
      {multiple && <button type="button" className="btn btn--block" disabled={picked.length === 0} onClick={() => send({ choices: picked })}>Ответить</button>}
    </fieldset>;
  }

  const guess = Number(written.trim().replace(",", ".").replace(/\s/g, ""));
  const ready = task.kind === "pictures" ? pictures.some((item) => item.trim())
    : task.kind === "order" || (!!written.trim() && (task.kind !== "number" || (Number.isFinite(guess) && Math.abs(guess) <= 1e12)));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (disabled || !ready) return;
    if (task.kind === "order") send({ order });
    else if (task.kind === "number") send({ guess });
    else if (task.kind === "pictures") send(pictures.map((item) => item.trim()));
    else send(written.trim());
  }
  function move(index: number, by: number) {
    setOrder((prev) => {
      const next = [...prev];
      [next[index], next[index + by]] = [next[index + by]!, next[index]!];
      return next;
    });
  }
  return <form onSubmit={submit}>
    <fieldset className="fr-reply" disabled={disabled}>
      <legend>{task.kind === "order" ? "Расставьте карточки по порядку" : task.kind === "pictures" ? "Ответы к картинкам" : "Ваш ответ"}</legend>
      {task.kind === "pictures" ? task.pictures.map((item, i) => <label key={i} className="field">
        <span>Картинка {i + 1}</span>
        {images && item.imageId && <MediaImage gameId={session.gameId} mediaId={item.imageId} variant="small" alt={item.alt} />}
        <input aria-label={`Ответ к картинке ${i + 1}`} maxLength={LIMITS.answer} value={pictures[i]}
          onChange={(e) => setPictures((prev) => prev.map((text, index) => index === i ? e.target.value : text))} />
      </label>) : task.kind === "order" ? <ol className="fr-reply__order">
        {order.map((id, i) => <li key={id}>
          <span>{task.options[id]}</span>
          <div className="actions">
            <button type="button" className="btn btn--secondary" aria-label={`Выше: ${task.options[id]}`} disabled={i === 0} onClick={() => move(i, -1)}>Выше</button>
            <button type="button" className="btn btn--secondary" aria-label={`Ниже: ${task.options[id]}`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>Ниже</button>
          </div>
        </li>)}
      </ol> : <label className="field">
        {task.kind === "number" ? (task.unit ? `Число (${task.unit})` : "Число") : "Ответ"}
        <input inputMode={task.kind === "number" ? "decimal" : "text"} maxLength={LIMITS.answer} value={written} onChange={(e) => setWritten(e.target.value)} />
      </label>}
      <button type="submit" className="btn btn--block" disabled={!ready}>Ответить</button>
    </fieldset>
  </form>;
}
