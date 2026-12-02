// Пульт «Рулетки судьбы»: выбор тем, вращение, задание и итог хода.
import { useEffect, useRef, useState } from "react";
import { PodiumHostList } from "../../components/live/Podium";
import { useServerNow } from "../../components/live/useServerNow";
import { NameText } from "../../components/NameText";
import { podiumDone, podiumNext } from "../../core/podium";
import { resultKey } from "../../core/session";
import { clock } from "../../data";
import type { Answer, Session, SessionChange } from "../../data/types";
import type { HostControlsProps } from "../types";
import { spinThemeOf, themeOptions } from "./bonuses";
import { availableTasks, catalogThemes, EFFECT_TITLES, MAX_TEAMS, RARITY_TITLES, themeById, type RouletteContent, type RouletteTask } from "./content";
import { backToThemes, effectiveChoices, hostChoose, hostSetAdded, isReady, onThemes, openThemes, parseRouletteResult, planWheel, rouletteAction, syncThemes, teamCandidates, themesNeeded, themesStatus } from "./logic";
import { answerSeed, randomSeed } from "./spin";
import {
  acceptOpenAnswer, adjustTurnScore, autoJudge, backTurn, battlePair, battleUsesVote, chooseRandomOpponent, closeBattle, currentTask, judgeTurn,
  needsRiskChoice, nextTurn, openSpunTask, pauseTurnTask, replaceTurnTask, resolveRisk, resumeTurnTask, riskAnswer, setBattleOpponent, spinAnswer, startSpin, startTurnTask,
  updateTaskBuzz, type TaskDecision,
} from "./turn";
import { activeTeams, automaticTask, validTaskAnswers } from "./tasks";

const isConflict = (e: unknown) => typeof e === "object" && e !== null && "code" in e && (e as { code: unknown }).code === "failed-precondition";
const pause = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));

function answerForHost(task: RouletteTask): string {
  if (task.kind === "choice" || task.kind === "speed") return task.correct.map((i) => task.options[i]).join(", ");
  if (task.kind === "number" && task.numberAnswer !== null) return task.unit ? task.numberAnswer + " " + task.unit : String(task.numberAnswer);
  if (task.kind === "order") return task.options.join(" → ");
  if (task.kind === "pictures") return task.pictures.map((item, i) => `${i + 1}. ${item.answers.join(", ")}`).join(" · ");
  return task.answers.join(", ");
}

function ScoreEditor({ teams, scores, name, busy, onSave }: {
  teams: string[];
  scores: Record<string, number>;
  name: (id: string) => string;
  busy: boolean;
  onSave: (id: string, value: number) => void;
}) {
  return <details>
    <summary>Свои очки</summary>
    {teams.map((id) => <form key={id + ":" + (scores[id] ?? 0)} className="actions" onSubmit={(event) => {
      event.preventDefault();
      const raw = new FormData(event.currentTarget).get("score");
      if (typeof raw === "string" && raw.trim()) onSave(id, Number(raw));
    }}>
      <label className="field">{name(id)}
        <input name="score" type="number" inputMode="numeric" min={0} step={1} max={100000} required defaultValue={scores[id] ?? 0} />
      </label>
      <button type="submit" className="btn btn--secondary" disabled={busy}>Сохранить</button>
    </form>)}
  </details>;
}

export function RouletteHostControls({ session, content, answers, participants, control, rehearsal }: HostControlsProps<RouletteContent>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const [syncRetry, setSyncRetry] = useState(0);
  const latest = useRef<Session>(session);
  const latestAnswers = useRef(answers);
  latestAnswers.current = answers;
  const latestParticipants = useRef(participants);
  latestParticipants.current = participants;
  const waiters = useRef<Array<() => void>>([]);
  useEffect(() => {
    latest.current = session;
    const done = waiters.current;
    waiters.current = [];
    done.forEach((w) => w());
  }, [session]);

  const r = parseRouletteResult(session.state.result);
  const turned = spinAnswer(session, answers);
  const isPlaying = session.state.phase === "playing" && session.state.stage !== "podium";
  const ticking = isPlaying && (r.mode === "spinning" || (r.mode === "task" && session.state.stage === "question"));
  const now = useServerNow(150, ticking);
  const autoAttempt = useRef("");
  const opponentAttempt = useRef("");
  const action = rouletteAction(session);
  const name = (pid: string | null | undefined) => (pid ? (session.leaderboard[pid]?.name ?? participants.find((p) => p.id === pid)?.name ?? "Команда") : "—");
  const themeName = (id: string) => themeById(content, id)?.name ?? "—";
  const catalog = catalogThemes(content);
  const need = themesNeeded(content);

  // Выбор капитанов → в сессию (экран и телефоны видят только её) и счётчик «Ответили». Сеть подвела — повтор через 3 с.
  const own = answers.filter((a) => a.step === 0);
  const teamKey = participants.filter((p) => p.kind === "team").map((p) => p.id).join(",") + "|" + Object.keys(session.leaderboard).join(",");
  const syncKey = action === "toWheel" ? own.map((a) => a.id + ":" + (a.submittedAt ?? 0)).join(",") + "|" + resultKey(session.state.result) + "|" + session.state.answered + "|" + teamKey : "";
  useEffect(() => {
    if (!syncKey || busy) return;
    const change = syncThemes(latest.current, content, latestParticipants.current, latestAnswers.current);
    if (!change) return;
    let alive = true;
    let retry: number | undefined;
    void control.apply(change).catch((e: unknown) => {
      // Повтор — только при сбое сети: постоянный отказ сервера повторять незачем.
      const code = typeof e === "object" && e !== null && "code" in e ? (e as { code: unknown }).code : null;
      if (alive && code === "unavailable") retry = window.setTimeout(() => setSyncRetry((n) => n + 1), 3000);
    });
    return () => {
      alive = false;
      window.clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- только при новых ответах, новой сессии или повторе
  }, [syncKey, busy, syncRetry]);

  function nextSession(): Promise<void> {
    return new Promise((done) => {
      const timer = window.setTimeout(done, 3000);
      waiters.current.push(() => {
        window.clearTimeout(timer);
        done();
      });
    });
  }

  /**
   * Запись пульта. make строит изменение по свежей сессии и ответам (latest): отказ 409 из-за второго пульта или нового
   * ответа — дождаться свежей сессии и построить заново (до трёх попыток); игра ушла дальше (make вернул null) — молча.
   * true — записано.
   */
  async function run(make: () => SessionChange | null | Promise<SessionChange | null>, clear?: number): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const change = await make();
        if (!change) return false;
        const arrived = rehearsal ? Promise.resolve() : nextSession();
        try {
          await control.apply(change);
        } catch (e) {
          if (!isConflict(e)) throw e;
          await arrived;
          continue;
        }
        // Ответы покидаемого шага — только после записи шага назад (Р-43, Н-3).
        if (clear !== undefined) await control.clearAnswers(clear).catch(() => control.clearAnswers(clear).catch(() => undefined));
        await arrived;
        return true;
      }
      setError("Игра изменилась — нажмите ещё раз.");
      return false;
    } catch {
      setError("Не получилось. Проверьте интернет и нажмите ещё раз.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** «К колесу» по свежим ответам; пришёл ответ, пока пульт считал, — заново (О-8, до трёх попыток). */
  async function toWheel() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        // Колесо уже собрал второй пульт — молча.
        if (!onThemes(latest.current)) return;
        const fresh = await control.freshAnswers(0);
        const plan = planWheel(latest.current, content, latestParticipants.current, fresh);
        if (!plan.ok) {
          if (onThemes(latest.current)) setError(plan.problems.join(" "));
          return;
        }
        const arrived = rehearsal ? Promise.resolve() : nextSession();
        try {
          await control.apply(plan.change);
          await arrived;
          return;
        } catch (e) {
          if (!isConflict(e)) throw e;
          // Пришёл ответ (сессия не меняется) или выбор со второго пульта (меняется): ждём недолго и пересчитываем.
          await Promise.race([arrived, pause(600)]);
        }
      }
      setError("Игра изменилась — нажмите ещё раз.");
    } catch {
      setError("Не получилось. Проверьте интернет и нажмите ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  function withAnswers(make: (current: Session, fresh: readonly Answer[]) => SessionChange | null) {
    const turnStep = latest.current.state.step;
    return run(async () => {
      if (latest.current.state.step !== turnStep) return null;
      const fresh = await control.freshAnswers(turnStep);
      if (latest.current.state.step !== turnStep) return null;
      return make(latest.current, fresh);
    });
  }

  const judge = (decision: TaskDecision) => withAnswers((current, fresh) => judgeTurn(current, content, decision, fresh));
  const liveTask = currentTask(content, r);
  const teams = activeTeams(r.order, session.leaderboard);
  const valid = liveTask ? validTaskAnswers(liveTask, r, session.state, teams, answers, participants) : [];
  const taskSync = isPlaying && r.mode === "task" && session.state.stage === "question" && liveTask;
  const risk = r.choosingRisk ? riskAnswer(session, r, answers) : null;
  const syncId = taskSync ? valid.map((a) => `${a.id}:${a.submittedAt}`).join("|") + "/" + resultKey(session.state.result) + "/" + session.state.answered + "/" + risk : "";
  useEffect(() => {
    if (!syncId || !liveTask || busy || rehearsal) return;
    if (r.choosingRisk) {
      if (risk !== null && opponentAttempt.current !== syncId) {
        opponentAttempt.current = syncId;
        void withAnswers(resolveRisk);
      }
      return;
    }
    if (r.choosingOpponent && valid.length > 0) {
      if (opponentAttempt.current === syncId) return;
      opponentAttempt.current = syncId;
      void withAnswers((current, fresh) => {
        const state = parseRouletteResult(current.state.result);
        if (!state.choosingOpponent) return null;
        const chosen = validTaskAnswers(liveTask, state, current.state, activeTeams(state.order, current.leaderboard), fresh)[0];
        const opponent = (chosen?.value as { opponent?: string } | undefined)?.opponent;
        return opponent ? setBattleOpponent(current, content, opponent, fresh) : null;
      });
      return;
    }
    const change = liveTask.kind === "buzz" ? updateTaskBuzz(session, content, answers)
      : session.state.answered !== valid.length ? { state: { answered: valid.length }, expect: {
        step: session.state.step, stage: "question" as const, result: resultKey(session.state.result),
      } } : null;
    if (change) void control.apply(change).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ответы и отпечаток текущего состояния
  }, [syncId, busy, rehearsal]);

  const removed = isPlaying && r.turn && r.mode !== "judged" && !session.leaderboard[r.turn.team];
  const spinningEnds = r.mode === "spinning" && r.spin && session.state.startedAt !== null
    ? session.state.startedAt + r.spin.durationMs : null;
  const shouldOpen = isPlaying && spinningEnds !== null && now >= spinningEnds;
  const autoKey = removed ? "removed:" + session.state.step
    : shouldOpen ? "open:" + session.state.step + ":" + r.spin?.id
    : turned ? "spin:" + answerSeed(turned) : "";
  useEffect(() => {
    if (!autoKey) {
      autoAttempt.current = "";
      return;
    }
    if (busy || autoAttempt.current === autoKey) return;
    autoAttempt.current = autoKey;
    if (removed) void judge("removed");
    else if (shouldOpen) {
      const expectedStep = session.state.step;
      void run(() => latest.current.state.step === expectedStep ? openSpunTask(latest.current) : null);
    } else if (turned) {
      const expectedStep = session.state.step;
      const seed = answerSeed(turned);
      const buttonLabel = turned.source === "bluetooth" || turned.source === "usb" ? turned.buzzAuthor : undefined;
      void run(() => latest.current.state.step === expectedStep ? startSpin(latest.current, content, seed, buttonLabel, spinThemeOf(turned.value)) : null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ключ привязан к действию и шагу
  }, [autoKey, busy]);

  function startEdit(team: string, themes: string[]) {
    setEditing(team);
    setDraft(themes);
  }

  if (session.state.stage === "podium") {
    const done = podiumDone(session);
    return (
      <div className="stack host-quiz">
        <PodiumHostList session={session} />
        <div className="actions">
          {done ? (
            <button type="button" className="btn btn--block host-quiz__primary" onClick={() => control.requestFinish()}>
              Завершить игру
            </button>
          ) : (
            <button type="button" className="btn btn--block host-quiz__primary" disabled={busy} onClick={() => void run(() => (latest.current.state.stage === "podium" ? podiumNext(latest.current) : null))}>
              Открыть следующее место
            </button>
          )}
        </div>
      </div>
    );
  }

  if (action === "openThemes") {
    const teams = teamCandidates(session, participants).length;
    return (
      <div className="stack host-quiz">
        <p className="eyebrow">Рулетка судьбы</p>
        <p className="muted">
          Капитаны выберут по {need === 1 ? "одной теме" : need + " темы"} на телефонах, из них соберётся общее колесо. Команд — от 2 до {MAX_TEAMS}.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          {teams === 0 && <p className="muted small">Ждём команды.</p>}
          <button type="button" className="btn btn--block host-quiz__primary" disabled={busy || teams === 0} onClick={() => void run(() => (rouletteAction(latest.current) === "openThemes" ? openThemes(latest.current, latestParticipants.current) : null))}>
            Открыть выбор тем
          </button>
        </div>
      </div>
    );
  }

  if (action === "toWheel") {
    const choices = effectiveChoices(content, r, answers);
    const status = themesStatus(content, session, participants, choices, r.added);
    const short = status.sectors.length < 3;
    return (
      <div className="stack host-quiz">
        <p className="eyebrow">Рулетка судьбы · выбор тем</p>
        <ul className="stack stack--tight fr-host-list">
          {status.queue.map((pid) => {
            const choice = choices[pid];
            return (
              <li key={pid} className="card stack stack--tight">
                <div className="fr-host-team">
                  <strong>
                    <NameText name={name(pid)} />
                  </strong>
                  <span className={isReady(choice) ? "success" : "muted"}>{isReady(choice) ? (choice.by === "host" ? "выбрал ведущий: " : "✓ ") + choice.themes.map(themeName).join(", ") : choice?.by === "host" ? "выбор снят — выбирает…" : "выбирает…"}</span>
                  {editing !== pid && (
                    <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => startEdit(pid, choice?.themes ?? [])}>
                      За команду
                    </button>
                  )}
                </div>
                {editing === pid && (
                  <div className="stack stack--tight">
                    <div className="fr-host-chips">
                      {catalog.map((t) => {
                        const on = draft.includes(t.id);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className={on ? "btn" : "btn btn--secondary"}
                            aria-pressed={on}
                            disabled={busy || (!on && draft.length >= need)}
                            onClick={() => setDraft((d) => (on ? d.filter((x) => x !== t.id) : [...d, t.id]))}
                          >
                            {t.name}
                          </button>
                        );
                      })}
                    </div>
                    <div className="fr-host-chips">
                      <button
                        type="button"
                        className="btn"
                        disabled={busy || draft.length !== need}
                        onClick={() => {
                          const themes = draft;
                          void run(() => hostChoose(latest.current, content, latestParticipants.current, latestAnswers.current, pid, themes)).then((ok) => ok && setEditing(null));
                        }}
                      >
                        Сохранить
                      </button>
                      {isReady(choice) && (
                        <button
                          type="button"
                          className="btn btn--quiet"
                          disabled={busy}
                          onClick={() => {
                            void run(() => hostChoose(latest.current, content, latestParticipants.current, latestAnswers.current, pid, [])).then((ok) => ok && setEditing(null));
                          }}
                        >
                          Снять выбор
                        </button>
                      )}
                      <button type="button" className="btn btn--quiet" onClick={() => setEditing(null)}>
                        Отмена
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {status.overflow.length > 0 && (
          <p className="error" role="status">
            Команд больше {MAX_TEAMS}: не попадут в игру — {status.overflow.map(name).join(", ")}. Объедините команды или уберите лишние в «Гостях».
          </p>
        )}
        <section className="stack stack--tight">
          <p className="eyebrow">В колесе: {status.sectors.length > 0 ? status.sectors.map(themeName).join(", ") : "пока пусто"}</p>
          {(short || r.added.length > 0) && (
            <>
              <p className="muted small">{short ? "Нужно хотя бы 3 темы — добавьте из каталога:" : "Темы, добавленные вами:"}</p>
              <div className="fr-host-chips">
                {catalog
                  .filter((t) => r.added.includes(t.id) || (short && !status.sectors.includes(t.id)))
                  .map((t) => {
                    const on = r.added.includes(t.id);
                    return (
                      <button key={t.id} type="button" className={on ? "btn" : "btn btn--secondary"} aria-pressed={on} disabled={busy} onClick={() => void run(() => hostSetAdded(latest.current, content, latestParticipants.current, latestAnswers.current, t.id, !on))}>
                        {on ? "✓ " : "+ "}
                        {t.name}
                      </button>
                    );
                  })}
              </div>
            </>
          )}
        </section>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          {status.problems.length > 0 && <p className="muted small">{status.problems.join(" ")}</p>}
          <button type="button" className="btn btn--block host-quiz__primary" disabled={busy || status.problems.length > 0} onClick={() => void toWheel()}>
            К колесу
          </button>
        </div>
      </div>
    );
  }

  const task = liveTask;
  const back = backToThemes(session, participants) ?? backTurn(session);
  const next = nextTurn(session, content, participants);
  const decision = r.judged?.decision;
  const answer = task ? answerForHost(task) : "";
  const spinTheme = r.spin ? themeById(content, r.spin.themeId) : undefined;
  const canReplace = !r.battleTally && session.state.startedAt === null && r.spin && !r.spin.replaced && spinTheme && availableTasks(content, spinTheme).some((option) => option.id !== task?.id);
  const turnStep = session.state.step;
  const pendingTask = r.mode === "task" && session.state.stage === "ready" && !r.pause;
  const waitingForSpin = r.mode === "spin";
  const runningTask = r.mode === "task" && session.state.stage === "question" && !r.choosingRisk;
  const riskPending = task && needsRiskChoice(r, task);
  const bonusThemes = themeOptions(r);
  const ownBonuses = [...new Set(r.effects.filter((effect) => effect.team === r.turn?.team && effect.status === "active")
    .map((effect) => EFFECT_TITLES[effect.kind]))];
  const rated = task && (task.kind === "dance" || task.kind === "karaoke") && task.rate === "captains";
  const automatic = task && (automaticTask(task) || rated);
  const pair = task?.kind === "battle" ? battlePair(session, r) : null;
  const battle = r.mode === "task" && task?.kind === "battle";
  const battleVoting = task && battle && battleUsesVote(session, task, r, participants);
  const canChooseOpponent = battle && !pair && (pendingTask || runningTask || Boolean(r.battleTally)) && !removed;
  const scoreByTeam = r.judged?.scores ?? (r.judged && r.turn ? { [r.turn.team]: r.judged.earned } : {});
  const wrongOpen = task?.kind === "open" && r.mode === "judged" && r.judged?.decision === "rejected" && r.turn &&
    answers.find((a) => a.step === turnStep && a.pid === r.turn?.team && typeof a.value === "string" &&
      (session.state.startedAt === null || (a.submittedAt ?? 0) >= session.state.startedAt));

  const atCurrentStep = (make: (current: Session) => SessionChange | null) =>
    run(() => latest.current.state.step === turnStep ? make(latest.current) : null);
  const goBack = () => void run(() => latest.current.state.step === turnStep
    ? (backToThemes(latest.current, latestParticipants.current) ?? backTurn(latest.current))?.change ?? null : null, back?.clearAnswers);
  const rotateForTeam = (themeId?: string) => {
    const seed = randomSeed();
    void atCurrentStep((current) => startSpin(current, content, seed, undefined, themeId));
  };
  const replaceTask = () => {
    const seed = randomSeed();
    void atCurrentStep((current) => replaceTurnTask(current, content, seed));
  };
  const judgeBuzz = (verdict: "right" | "wrong" | "close") => {
    const speaker = r.buzz?.current ?? null;
    return withAnswers((current, fresh) => {
      const currentSpeaker = parseRouletteResult(current.state.result).buzz?.current ?? null;
      return currentSpeaker === speaker ? updateTaskBuzz(current, content, fresh, verdict) : null;
    });
  };
  const settleBattle = (pick?: string) => withAnswers((current, fresh) =>
    parseRouletteResult(current.state.result).opponent === r.opponent
      ? closeBattle(current, content, fresh, latestParticipants.current, pick) : null);

  return (
    <div className="stack host-quiz">
      <p className="eyebrow">Рулетка судьбы{r.turn ? " · ход " + r.turn.n + " · круг " + r.turn.round + " из " + content.rounds : ""}</p>
      <div className="card stack stack--tight">
        <p>Очередь: {r.order.map(name).join(" → ")}</p>
        <p>Ход команды <strong><NameText name={name(r.turn?.team)} /></strong></p>
        {r.spin?.buttonLabel && <p className="muted small">Запуск с кнопки «{r.spin.buttonLabel}»</p>}
        {task && r.mode !== "spinning" && (
          <>
            <h2>{task.title}</h2>
            <p>{task.text}</p>
            <p className="muted">{RARITY_TITLES[task.rarity]} · {task.kind === "bonus" ? EFFECT_TITLES[task.effect] : task.points + " очков"}</p>
            {task.alt && <p>Замена: {task.alt}</p>}
            {task.note && <p>Заметка ведущему: {task.note}</p>}
            {answer && <p>Ответ: {answer}</p>}
          </>
        )}
        {r.mode === "spinning" && <p role="status">Колесо крутится…</p>}
        {ownBonuses.length > 0 && <p>Бонусы команды · {ownBonuses.join(", ")}</p>}
        {r.choosingRisk && <p role="status">Капитан решает, играть ли «Всё или ничего».</p>}
        {r.mode === "task" && r.risk === true && <p>Команда играет «Всё или ничего».</p>}
        {pair && <p>Батл: {name(pair[0])} и {name(pair[1])}</p>}
        {r.battleTally && r.mode === "task" && <p role="status">Ничья. Выберите победителя или поделите очки.</p>}
        {task?.kind === "buzz" && r.mode === "task" && r.buzz?.current &&
          <p role="status">Отвечает {name(r.buzz.current)} {r.buzz.authors?.[r.buzz.current]}</p>}
        {r.mode === "judged" && Object.keys(scoreByTeam).length > 0 && (
          <ul>{Object.entries(scoreByTeam).map(([id, points]) => <li key={id}>{name(id)} · {points}</li>)}</ul>
        )}
        {wrongOpen && r.turn && task && <p>Ответ команды: {String(wrongOpen.value)} <button type="button" className="btn btn--secondary"
          disabled={busy} onClick={() => void withAnswers((current, fresh) => acceptOpenAnswer(current, content, fresh))}>Засчитать этот ответ</button></p>}
        {r.mode === "judged" && r.judged?.decision !== "removed" && <ScoreEditor teams={teams} scores={scoreByTeam} name={name} busy={busy}
          onSave={(team, points) => void atCurrentStep((current) => adjustTurnScore(current, team, points))} />}

        {r.effects.length > 0 && (
          <details>
            <summary>Журнал бонусов</summary>
            <ul>{r.effects.slice(-12).reverse().map((effect) => <li key={effect.id}>
              Ход {effect.id} · {name(effect.team)} · {EFFECT_TITLES[effect.kind]} · {
                effect.status === "active" ? "активен" : effect.status === "consumed" ? "использован" : "отменён"
              }
            </li>)}</ul>
          </details>
        )}
        {decision && <p role="status">{decision === "accepted" ? "Засчитано" : decision === "rejected" ? "Не засчитано" : "Ход пропущен"}</p>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {waitingForSpin && !removed && (
          <>
            {bonusThemes.map((id) => <button key={id} type="button" className="btn btn--secondary btn--block"
              disabled={busy || Boolean(turned)} onClick={() => rotateForTeam(id)}>
              Крутить на «{themeById(content, id)?.name}» за команду
            </button>)}
            <button type="button" className="btn btn--block host-quiz__primary" disabled={busy || Boolean(turned)} onClick={() => rotateForTeam()}>
              {bonusThemes.length ? "Случайная тема за команду" : "Крутить за команду"}
            </button>
          </>
        )}
        {r.mode === "spinning" && !removed && (
          <button type="button" className="btn btn--block host-quiz__primary" disabled={busy} onClick={() => void atCurrentStep(openSpunTask)}>
            Открыть задание
          </button>
        )}
        {pendingTask && task && !removed && (riskPending || !battle || pair) && !r.battleTally && (
          <>
            <button type="button" className="btn btn--block host-quiz__primary" disabled={busy} onClick={() => void atCurrentStep((current) => startTurnTask(current, content))}>
              {riskPending ? "Предложить капитану риск" : "Старт"}
            </button>
          </>
        )}
        {r.choosingRisk && !removed && <button type="button" className="btn btn--secondary" disabled={busy}
          onClick={() => void withAnswers((current, fresh) => resolveRisk(current, fresh, true))}>Продолжить без риска</button>}
        {pendingTask && task && !removed && canReplace &&
          <button type="button" className="btn btn--secondary" disabled={busy} onClick={replaceTask}>Заменить задание</button>}
        {canChooseOpponent && !riskPending && (
          <>
            {task?.opponent === "captain" && !r.choosingOpponent && pendingTask &&
              <button type="button" className="btn" disabled={busy} onClick={() => void atCurrentStep((current) => setBattleOpponent(current, content, null))}>Капитан выбирает соперника</button>}
            {r.choosingOpponent && <p className="muted" role="status">Капитан выбирает соперника на телефоне.</p>}
            {task?.opponent === "random" && teams.length >= 2 && <button type="button" className="btn" disabled={busy} onClick={() => {
              const seed = randomSeed();
              void withAnswers((current, fresh) => {
                const team = chooseRandomOpponent(current, seed);
                return team ? setBattleOpponent(current, content, team, fresh) : null;
              });
            }}>Случайный соперник</button>}
            {(task?.opponent === "host" || r.opponent) && teams.filter((id) => id !== r.turn?.team).map((id) => (
              <button key={id} type="button" className="btn btn--secondary" disabled={busy}
                onClick={() => void withAnswers((current, fresh) => setBattleOpponent(current, content, id, fresh))}>Выбрать «{name(id)}»</button>
            ))}
            {(!pendingTask || teams.length < 2) && <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => {
              void judge("skipped");
            }}>Закрыть без очков</button>}
          </>
        )}
        {r.mode === "task" && r.pause && !removed && (
          <button type="button" className="btn btn--block host-quiz__primary" disabled={busy} onClick={() => void atCurrentStep((current) => resumeTurnTask(current, Date.now() + clock.offset()))}>
            Продолжить
          </button>
        )}
        {runningTask && task && !removed && (
          <>
            {!r.battleTally && pauseTurnTask(session, now) && (
              <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void atCurrentStep((current) => pauseTurnTask(current, Date.now() + clock.offset()))}>Пауза</button>
            )}
            {automatic && <button type="button" className="btn" disabled={busy}
              onClick={() => void withAnswers((current, fresh) => autoJudge(current, content, fresh))}>{rated ? "Подвести оценки" : "Показать ответ"}</button>}
            {task.kind === "buzz" && (
              <>
                <button type="button" className="btn" disabled={busy || !r.buzz?.current}
                  onClick={() => void judgeBuzz("right")}>Верно</button>
                <button type="button" className="btn btn--secondary" disabled={busy || !r.buzz?.current}
                  onClick={() => void judgeBuzz("wrong")}>Неверно</button>
                <button type="button" className="btn btn--quiet" disabled={busy}
                  onClick={() => void judgeBuzz("close")}>Закрыть без очков</button>
              </>
            )}
            {battle && battleVoting && !r.battleTally && <button type="button" className="btn" disabled={busy}
              onClick={() => void settleBattle()}>Подвести голосование</button>}
            {!automatic && task.kind !== "buzz" && !battle && (
              <>
                <button type="button" className="btn" disabled={busy} onClick={() => void judge("accepted")}>Засчитать</button>
                <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void judge("rejected")}>Не засчитано</button>
                <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => void judge("skipped")}>Пропустить</button>
              </>
            )}
          </>
        )}
        {battle && pair && !removed && (r.battleTally || (runningTask && !battleVoting)) && (
          <>
            {pair.map((id) => <button key={id} type="button" className="btn btn--secondary" disabled={busy}
              onClick={() => void settleBattle(id)}>Победили «{name(id)}»</button>)}
            {r.battleTally && <button type="button" className="btn" disabled={busy}
              onClick={() => void settleBattle("split")}>Поровну</button>}
            <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => void judge("skipped")}>Пропустить</button>
          </>
        )}
        {next && (
          <button type="button" className="btn btn--block host-quiz__primary" disabled={busy} onClick={() => void atCurrentStep((current) => nextTurn(current, content, latestParticipants.current))}>
            {next.state?.stage === "podium" ? "Наградить" : next.state?.result && parseRouletteResult(next.state.result).turn?.extra ? "Ещё вращение" : "Следующая команда"}
          </button>
        )}
        {removed && (
          <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void judge("removed")}>Закрыть ход удалённой команды</button>
        )}
        {back && (
          <button type="button" className="btn btn--secondary btn--block" disabled={busy} onClick={goBack}>
            {turnStep === 1 ? "Назад к выбору тем" : "Назад"}
          </button>
        )}
      </div>
    </div>
  );
}
