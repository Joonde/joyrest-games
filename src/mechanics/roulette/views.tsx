// «Рулетка судьбы»: экран зала и телефоны.
import { useEffect, useRef, useState } from "react";
import { playSound } from "../../components/live/sound";
import { Confetti } from "../../components/live/Confetti";
import { BoardView } from "../../components/live/BoardView";
import { useServerNow } from "../../components/live/useServerNow";
import { MediaImage } from "../../components/media/MediaImage";
import { NameText } from "../../components/NameText";
import { pointsLabel } from "../../core/results";
import { acceptsAnswers, secondsLeft } from "../../core/session";
import { clock } from "../../data";
import type { Session } from "../../data/types";
import type { PlayerViewProps, ViewProps } from "../types";
import { riskOf, themeOptions } from "./bonuses";
import { catalogThemes, EFFECT_TITLES, MAX_TEAMS, RARITY_TITLES, themeById, type RouletteContent, type RouletteTask } from "./content";
import { isReady, parseRouletteResult, parseThemesAnswer, themesNeeded, type RouletteResult, type ThemesAnswer } from "./logic";
import { wheelRotation } from "./spin";
import { currentTask, nextTurn } from "./turn";
import { RouletteTaskVideo } from "./TaskVideo";
import { useTaskMusic } from "./useTaskMusic";
import { orderShown } from "../quiz/logic";
import { activeTeams, taskAnswerSlot, type TaskAnswer } from "./tasks";
import { WheelFace } from "./WheelFace";
import { TaskAnswerForm } from "./TaskAnswerForm";
import "./roulette.css";

export type RouletteAnswerValue = ThemesAnswer | { spin: true; themeId?: string } | { rouletteRisk: boolean } | TaskAnswer;

const nameOf = (session: Session, pid: string | null | undefined) => (pid ? (session.leaderboard[pid]?.name ?? "Команда") : "");

const themeNames = (content: RouletteContent, ids: readonly string[]) => ids.map((id) => themeById(content, id)?.name ?? "—").join(", ");

/** Команды на выборе тем: очередь, которую записал пульт (порядок входа, до восьми), потом остальные — «не в игре». */
function teamsOf(session: Session, r: RouletteResult): { queue: string[]; extra: string[] } {
  const boardTeams = Object.entries(session.leaderboard).filter(([, entry]) => entry.kind === "team").map(([id]) => id);
  const queue = r.queue.length > 0 ? r.queue.filter((pid) => boardTeams.includes(pid)) : boardTeams.slice(0, MAX_TEAMS);
  return { queue, extra: boardTeams.filter((pid) => !queue.includes(pid) && (r.queue.length >= MAX_TEAMS || queue.length >= MAX_TEAMS)) };
}

/** Команда сверх восьми — в эту игру не попадает (Р-8). */
function outOfQueue(session: Session, r: RouletteResult, pid: string): boolean {
  return teamsOf(session, r).extra.includes(pid);
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const refresh = () => setReduced(query.matches);
    query.addEventListener("change", refresh);
    refresh();
    return () => query.removeEventListener("change", refresh);
  }, []);
  return reduced;
}

function useSpinVibration(session: Session, r: RouletteResult, captain: boolean) {
  const reduceMotion = useReducedMotion();
  const spin = captain && r.mode === "spinning" ? r.spin : null;
  const startedAt = session.state.startedAt;
  const end = spin && startedAt !== null ? startedAt + spin.durationMs : null;
  const id = spin?.id;
  useEffect(() => {
    if (!id || end === null || reduceMotion || typeof navigator.vibrate !== "function") return;
    const wait = end - (Date.now() + clock.offset());
    if (wait <= 0) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(45);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [end, id, reduceMotion]);
}

function Wheel({ session, content, r }: { session: Session; content: RouletteContent; r: RouletteResult }) {
  const reduceMotion = useReducedMotion();
  const now = useServerNow(32, r.mode === "spinning" && !reduceMotion);
  const angle = r.spin && r.mode === "spinning" && session.state.startedAt !== null
    ? reduceMotion ? r.spin.angle : wheelRotation(r.spin, now - session.state.startedAt)
    : 0;
  const ticking = r.mode === "spinning" && !reduceMotion && r.sectors.length > 1 ? r.spin?.id : null;
  const sector = Math.floor(angle * r.sectors.length / 360);
  const lastTick = useRef({ spin: ticking, sector, at: 0 });
  useEffect(() => {
    const last = lastTick.current;
    const at = performance.now();
    if (ticking && ticking === last.spin && sector !== last.sector && at - last.at >= 90) {
      playSound("tick");
      lastTick.current = { spin: ticking, sector, at };
    } else if (ticking !== last.spin) {
      lastTick.current = { spin: ticking, sector, at: 0 };
    }
  }, [sector, ticking]);
  return <WheelFace content={content} sectors={r.sectors} angle={angle} />;
}

function Wheelplan({ session, content, r }: { session: Session; content: RouletteContent; r: RouletteResult }) {
  return (
    <div className="fr-plan">
      <Wheel session={session} content={content} r={r} />
      <p className="fr-plan__turn">
        Крутит: <strong><NameText name={nameOf(session, r.turn?.team)} /></strong>
      </p>
      <ol className="fr-plan__queue" aria-label="Очередь">
        {r.order.map((pid) => (
          <li key={pid} className={pid === r.turn?.team ? "is-now" : undefined}>
            <NameText name={nameOf(session, pid)} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function TaskCard({ session, task, r, showImages, hall = false }: { session: Session; task: RouletteTask; r: RouletteResult; showImages: boolean; hall?: boolean }) {
  const now = useServerNow(250, r.mode === "task" && session.state.stage === "question" && task.seconds > 0);
  const seconds = r.pause ? Math.ceil(r.pause.leftMs / 1000)
    : r.mode === "task" && session.state.stage === "question" ? secondsLeft(session.state, now)
    : r.mode === "task" ? task.seconds || null : null;
  const result = r.judged?.decision;
  return (
    <article className="fr-task">
      <p>{RARITY_TITLES[task.rarity]} · {task.kind === "bonus" ? EFFECT_TITLES[task.effect] : pointsLabel(task.points)}</p>
      <h2>{task.title}</h2>
      <p className="fr-task__text">{task.text}</p>
      {showImages && task.imageId && <MediaImage gameId={session.gameId} mediaId={task.imageId} variant="full" alt={task.imageAlt}
        className={`fr-task__image fr-task__image--${task.imageFit}`} />}
      {(task.kind === "choice" || task.kind === "speed") && task.options.length > 0 && (
        <ol className="fr-task__options">{task.options.map((option, i) => <li key={i}>{option}</li>)}</ol>
      )}
      {task.kind === "order" && <ol className="fr-task__options">
        {(r.mode === "judged" ? task.options.map((_, i) => i) : orderShown(task)).map((i) => <li key={i}>{task.options[i]}</li>)}
      </ol>}
      {task.kind === "pictures" && showImages && <ol className="fr-task__pictures">
        {task.pictures.map((picture, i) => <li key={i}>{picture.imageId &&
          <MediaImage gameId={session.gameId} mediaId={picture.imageId} variant="small" alt={picture.alt} />}</li>)}
      </ol>}
      {hall && r.mode === "task" && task.video.source !== "none" && (
        <RouletteTaskVideo key={task.id + ":" + task.video.source + ":" + task.video.url} task={task} playing={session.state.stage === "question" && !r.choosingOpponent && !r.choosingRisk} />
      )}
      {r.mode === "judged" && (task.kind === "choice" || task.kind === "speed") && <p>Верный ответ: {task.correct.map((i) => task.options[i]).join(", ")}</p>}
      {r.mode === "judged" && (task.kind === "open" || task.kind === "buzz") && task.answers.length > 0 && <p>Ответ: {task.answers.join(", ")}</p>}
      {r.mode === "judged" && task.kind === "number" && task.numberAnswer !== null && <p>Ответ: {task.numberAnswer} {task.unit}</p>}
      {r.mode === "judged" && task.kind === "pictures" && <ol className="fr-task__options">
        {task.pictures.map((item, i) => <li key={i}>{item.answers.join(", ")}</li>)}
      </ol>}
      {task.kind === "buzz" && r.mode === "task" && r.buzz?.current && <p role="status">Отвечает <NameText name={nameOf(session, r.buzz.current)} /></p>}
      {task.kind === "battle" && r.opponent && <p><NameText name={nameOf(session, r.turn?.team)} /> и <NameText name={nameOf(session, r.opponent)} /></p>}
      {task.kind === "battle" && (r.judged?.votes ?? r.battleTally) && <ul className="fr-task__options">
        {Object.entries(r.judged?.votes ?? r.battleTally ?? {}).map(([id, n]) => <li key={id}><NameText name={nameOf(session, id)} /> · {n}</li>)}
      </ul>}
      {r.choosingRisk && <p role="status">Капитан решает, играть ли «Всё или ничего».</p>}
      {r.mode === "task" && r.risk === true && <p>Команда играет «Всё или ничего».</p>}
      {task.alt && <p>Замена: {task.alt}</p>}
      {seconds !== null && <p className="fr-task__time" role="timer" aria-label={r.pause ? "Пауза" : "Время на задание"}>
        {r.pause ? "Пауза · " : ""}{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </p>}
      {result && <p>{result === "accepted" ? "Засчитано" : result === "rejected" ? "Не засчитано" : "Ход пропущен"}</p>}
    </article>
  );
}

export function RouletteScreenView({ session, content }: ViewProps<RouletteContent>) {
  const r = parseRouletteResult(session.state.result);
  const { stage, step } = session.state;
  const task = currentTask(content, r);
  useTaskMusic(session, task, r);
  const reduceMotion = useReducedMotion();
  const burst = !reduceMotion && stage === "reveal" && r.mode === "judged" &&
    r.judged?.decision === "accepted" && task?.clip.confetti ? r.spin?.id : null;
  const introUntil = content.intro && r.mode === "task" && stage === "ready" && !r.pause ? r.spin?.introUntil : undefined;
  const now = useServerNow(120, introUntil !== undefined);
  const completed = r.mode === "judged" && content.boardMode === "rounds" ? nextTurn(session, content, []) : null;
  const next = completed ? parseRouletteResult(completed.state?.result).turn : null;
  const showBoard = r.mode === "judged" && (content.boardMode === "each" || (completed !== null &&
    (completed.state?.stage === "podium" || (next?.round ?? 0) > (r.turn?.round ?? 0))));
  if (stage === "ready" && step === 0) {
    return (
      <div className="fr-screen">
        <span className="quiz-screen__badge">Рулетка судьбы</span>
        <h2 className="fr-screen__title">Скоро выбираем темы</h2>
        <p className="fr-screen__note">Капитаны выберут темы на телефонах — из них соберём общее колесо.</p>
      </div>
    );
  }
  if (r.mode === "themes") {
    const { queue, extra } = teamsOf(session, r);
    const need = themesNeeded(content);
    return (
      <div className="fr-screen">
        <span className="quiz-screen__badge">Рулетка судьбы · выбор тем</span>
        <h2 className="fr-screen__title">Капитаны, выберите {need === 1 ? "тему" : need + " темы"} на телефоне</h2>
        <ul className="fr-teams">
          {queue.map((pid) => {
            const choice = r.choices[pid];
            return (
              <li key={pid} className={"fr-team" + (isReady(choice) ? " is-ready" : "")}>
                <span className="fr-team__name">
                  <NameText name={nameOf(session, pid)} />
                </span>
                <span className="fr-team__state">{isReady(choice) ? "✓ " + themeNames(content, choice.themes) : "выбирает…"}</span>
              </li>
            );
          })}
        </ul>
        {extra.length > 0 && <p className="fr-screen__note">Команд больше {MAX_TEAMS}: в этой игре не участвуют — {extra.map((pid) => nameOf(session, pid)).join(", ")}.</p>}
      </div>
    );
  }
  return (
    <div className="fr-screen">
      {burst && <Confetti burst={`roulette:${session.id}:${session.program?.index ?? 0}:${burst}`} />}
      <span className="quiz-screen__badge">Рулетка судьбы{r.turn ? " · ход " + r.turn.n + " · круг " + r.turn.round : ""}</span>
      {task && (r.mode === "task" || r.mode === "judged") ? (
        <>
          <p className="fr-plan__turn">Ход команды <NameText name={nameOf(session, r.turn?.team)} /></p>
          {introUntil && now < introUntil ? (
            <article className="fr-task fr-task--intro">
              <p>{RARITY_TITLES[task.rarity]}</p>
              <h2>Выпало задание</h2>
            </article>
          ) : (
            <div className={showBoard ? "fr-screen__result" : "fr-screen__task"}>
              <TaskCard session={session} task={task} r={r} showImages hall />
              {showBoard && <BoardView leaderboard={session.leaderboard} title="Счёт команд" showLast={false} limit={MAX_TEAMS} />}
            </div>
          )}
        </>
      ) : (
        <>
          <Wheelplan session={session} content={content} r={r} />
          <p className="fr-screen__note">{r.mode === "spinning" ? "Колесо крутится…" : r.mode === "judged" ? "Ход пропущен" : "Колесо собрано."}</p>
        </>
      )}
    </div>
  );
}

/**
 * Выбор тем на телефоне капитана: ровно нужное число тем и «Подтвердить»; после — «Изменить» (Р-5). Что показать,
 * решает сессия, а не память телефона: выбор ведущего (сделан или снят) важнее своего ответа; после «Назад к выбору
 * тем» и перезагрузки готовность видна по сессии.
 */
function ThemesPicker({ content, r, pid, myAnswer, sending, onAnswer }: { content: RouletteContent; r: RouletteResult; pid: string; myAnswer: ThemesAnswer | null; sending: boolean; onAnswer: (v: ThemesAnswer) => void }) {
  const catalog = catalogThemes(content);
  const need = themesNeeded(content);
  const choice = r.choices[pid];
  const byHost = choice?.by === "host";
  const mineReady = myAnswer?.confirmed === true && myAnswer.themes.length === need;
  // Готово: ведущий выбрал за команду; или свой подтверждённый ответ; или своего ответа нет, а в сессии — выбор капитана.
  // Капитан подтвердил свой выбор поверх выбора ведущего: показываем его, пока пульт не перенёс ответ в сессию.
  const choiceKey = (choice?.by ?? "") + ":" + (choice?.at ?? 0) + ":" + (choice?.themes.join(",") ?? "");
  const [over, setOver] = useState<{ key: string; themes: string[] } | null>(null);
  const overHost = over && over.key === choiceKey && myAnswer?.confirmed ? over.themes : null;
  const shown: string[] | null = overHost ?? (byHost ? (isReady(choice) ? choice.themes : null) : myAnswer ? (mineReady ? myAnswer.themes : null) : isReady(choice) ? choice.themes : null);
  const [picked, setPicked] = useState<string[]>(() => myAnswer?.themes ?? choice?.themes ?? []);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (byHost) setPicked(choice?.themes ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только при смене выбора ведущего
  }, [byHost, choice?.themes.join(",")]);
  useEffect(() => {
    if (shown === null) setEditing(false);
  }, [shown === null]);

  if (shown && !editing) {
    return (
      <div className="stack stack--tight">
        <p className="success">{byHost && !overHost ? "Ведущий выбрал за вас: " : "Готово: "}{themeNames(content, shown)}</p>
        <p className="muted small">Пока ведущий не собрал колесо, выбор можно поменять.</p>
        <button
          type="button"
          className="btn btn--secondary btn--block"
          disabled={sending}
          onClick={() => {
            setPicked(shown);
            setOver(null);
            if (byHost) setEditing(true);
            else onAnswer({ themes: shown, confirmed: false });
          }}
        >
          Изменить
        </button>
      </div>
    );
  }
  const toggle = (id: string) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length < need ? [...list, id] : list));
  return (
    <div className="stack stack--tight">
      <h2>Выберите {need === 1 ? "тему" : need + " темы"}</h2>
      {byHost && !isReady(choice) && <p className="muted small">Ведущий снял выбор — выберите заново.</p>}
      <div className="fr-pick" role="group" aria-label="Темы">
        {catalog.map((t) => {
          const on = picked.includes(t.id);
          return (
            <label key={t.id} className="choice">
              <input type="checkbox" checked={on} disabled={sending || (!on && picked.length >= need)} onChange={() => toggle(t.id)} />
              <span className="choice__text">
                <span className="choice__title">{t.name}</span>
              </span>
            </label>
          );
        })}
      </div>
      <button
        type="button"
        className="btn btn--block"
        disabled={sending || picked.length !== need}
        onClick={() => {
          setEditing(false);
          if (byHost) setOver({ key: choiceKey, themes: picked });
          onAnswer({ themes: picked, confirmed: true });
        }}
      >
        Подтвердить
      </button>
    </div>
  );
}

export function RoulettePlayerView({ session, content, pid, role, myAnswer, sending, onAnswer, personal }: PlayerViewProps<RouletteContent, RouletteAnswerValue>) {
  const r = parseRouletteResult(session.state.result);
  const { stage, step } = session.state;
  const now = useServerNow(250, r.mode === "task" && stage === "question" && session.state.timeLimit !== null);
  const me = session.leaderboard[pid];
  useSpinVibration(session, r, r.turn?.team === pid && role === "captain");
  const head = (
    <p className="eyebrow">
      Рулетка судьбы{me ? " · " + pointsLabel(me.score) : ""}
    </p>
  );
  if (stage === "ready" && step === 0) {
    return (
      <div className="quiz-phone quiz-phone--center">
        {head}
        <h2>Скоро начнём</h2>
        <p className="muted">{role === "member" ? "Капитан выберет темы для колеса." : "Сейчас вы выберете темы для общего колеса."}</p>
      </div>
    );
  }
  if (r.mode === "themes") {
    const choice = r.choices[pid];
    const mine = myAnswer ? parseThemesAnswer(myAnswer.value, content) : null;
    if (outOfQueue(session, r, pid)) {
      return (
        <div className="quiz-phone quiz-phone--center">
          {head}
          <h2>Команд уже {MAX_TEAMS}</h2>
          <p className="muted">В этой игре ваша команда не участвует — попросите ведущего объединить команды.</p>
        </div>
      );
    }
    return (
      <div className="quiz-phone">
        {head}
        {role === "member" ? (
          <>
            <h2>Капитан выбирает темы</h2>
            <p className="muted">{isReady(choice) ? "Выбрано: " + themeNames(content, choice.themes) : "Вы в команде. Темы выбирает капитан."}</p>
          </>
        ) : (
          <ThemesPicker key={step} content={content} r={r} pid={pid} myAnswer={mine} sending={sending} onAnswer={onAnswer} />
        )}
      </div>
    );
  }
  const task = currentTask(content, r);
  const ownTurn = r.turn?.team === pid;
  const teams = activeTeams(r.order, session.leaderboard);
  const slot = task ? taskAnswerSlot(task, r, teams, pid, role === "captain") : null;
  const canSend = acceptsAnswers(session.state, now) && !r.battleTally;
  const earned = r.judged?.scores?.[pid];
  const bonusThemes = ownTurn ? themeOptions(r) : [];
  const taskAnswer = myAnswer && riskOf(myAnswer.value) !== null ? null : myAnswer;
  const bonuses = [...new Set(r.effects.filter((effect) => effect.team === pid && effect.status === "active")
    .map((effect) => EFFECT_TITLES[effect.kind]))];

  return (
    <div className="quiz-phone">
      {head}
      {bonuses.length > 0 && <p className="muted small">Бонусы команды · {bonuses.join(", ")}</p>}
      {task && (r.mode === "task" || r.mode === "judged") ? (
        <>
          <TaskCard session={session} task={task} r={r} showImages={content.phoneImages} />
          {r.mode === "judged" && earned !== undefined && <p role="status">За задание · {pointsLabel(earned)}</p>}
          {r.choosingRisk && ownTurn && role === "captain" && (
            <fieldset className="fr-reply" disabled={!canSend || sending || myAnswer !== null}>
              <legend>Всё или ничего</legend>
              <p>За успех — двойные очки. За неудачу теряете очки задания с учётом множителей, в пределах вашего счёта.</p>
              <button type="button" className="btn btn--block" onClick={() => onAnswer({ rouletteRisk: true })}>Рискнуть</button>
              <button type="button" className="btn btn--secondary btn--block" onClick={() => onAnswer({ rouletteRisk: false })}>Играть без риска</button>
            </fieldset>
          )}
          {r.mode === "task" && !r.choosingRisk && slot && (slot === "team" || personal) && (
            <TaskAnswerForm key={`${step}-${task.id}-${session.state.startedAt}`} task={task} result={r} session={session} teams={teams} team={pid}
              open={canSend} answer={slot === "team" ? taskAnswer : personal?.value} sending={slot === "team" ? sending : personal!.sending}
              images={content.phoneImages} send={slot === "team" ? onAnswer : personal!.send} />
          )}
        </>
      ) : (
        <>
          <h2>{r.mode === "spinning" ? "Колесо крутится" : ownTurn ? "Ваш ход!" : "Колесо собрано"}</h2>
          {r.turn && !ownTurn && <p>Ход команды <NameText name={nameOf(session, r.turn.team)} /></p>}
          {r.mode === "spin" && ownTurn && role === "captain" && stage === "question" && (
            <>
              {bonusThemes.length > 0 && <fieldset className="fr-reply" disabled={sending || myAnswer !== null}>
                <legend>Выберите тему для колеса</legend>
                {bonusThemes.map((id) => <button key={id} type="button" className="btn btn--secondary btn--block"
                  onClick={() => onAnswer({ spin: true, themeId: id })}>{themeById(content, id)?.name}</button>)}
              </fieldset>}
              <button type="button" className="btn btn--block" disabled={sending || myAnswer !== null}
                onClick={() => onAnswer({ spin: true })}>{bonusThemes.length ? "Случайная тема" : "Крутить"}</button>
            </>
          )}
          {r.mode === "spin" && ownTurn && role === "member" && <p>Колесо запускает капитан.</p>}
        </>
      )}
    </div>
  );
}
