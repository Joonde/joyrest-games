import type { PreviewContext, PreviewDriver, PreviewMove } from "../preview";
import { spinThemeOf, themeOptions } from "./bonuses";
import { catalogThemes, type RouletteContent, type RouletteTask } from "./content";
import { openThemes, parseRouletteResult, planWheel, rouletteAction, syncThemes, themesNeeded, type RouletteResult } from "./logic";
import { answerSeed } from "./spin";
import { activeTeams, automaticTask, multipleChoice, taskAnswerSlot, type TaskAnswer } from "./tasks";
import {
  autoJudge, battlePair, battleUsesVote, chooseRandomOpponent, closeBattle, currentTask, judgeTurn, nextTurn, openSpunTask,
  needsRiskChoice, resolveRisk, setBattleOpponent, spinAnswer, startSpin, startTurnTask, updateTaskBuzz,
} from "./turn";

function sampleAnswer(task: RouletteTask, r: RouletteResult): TaskAnswer | null {
  switch (task.kind) {
    case "choice":
      return multipleChoice(task) ? { choices: task.correct } : task.correct[0] ?? 0;
    case "speed": return task.correct[0] ?? 0;
    case "open": return task.answers[0] ?? "Пример ответа";
    case "order": return { order: task.options.map((_, i) => i) };
    case "pictures": return task.pictures.map((item) => item.answers[0] ?? "");
    case "number": return { guess: task.numberAnswer ?? 0 };
    case "buzz": return { buzz: true };
    case "dance":
    case "karaoke": return { rate: 4 };
    case "battle": return r.turn ? { vote: r.turn.team } : null;
    default: return null;
  }
}

function previewTask({ session, content, participants, answers }: PreviewContext<RouletteContent>, r: RouletteResult, task: RouletteTask): PreviewMove {
  const started = session.state.stage === "question";
  const pair = battlePair(session, r);
  if (r.choosingRisk) {
    const change = resolveRisk(session, answers);
    return change ? { label: "Пульт: выбор риска принят", change }
      : { label: "Капитан выбирает «Всё или ничего»", answers: [{ pid: r.turn!.team, value: { rouletteRisk: true } }] };
  }
  if (!started && needsRiskChoice(r, task)) return { label: "Пульт: предлагает риск", change: startTurnTask(session, content) };
  if (!started && task.kind === "battle" && !pair) {
    const opponent = chooseRandomOpponent(session, r.spin?.id ?? String(session.state.step));
    return { label: "Выбран соперник", change: opponent ? setBattleOpponent(session, content, opponent) : judgeTurn(session, content, "skipped", answers) };
  }
  if (!started && !r.battleTally) return { label: "Пульт: «Старт»", change: startTurnTask(session, content) };
  const order = activeTeams(r.order, session.leaderboard);
  const example = sampleAnswer(task, r);
  if (started && answers.every((answer) => (answer.submittedAt ?? 0) < (session.state.startedAt ?? 0)) && example !== null) {
    const sample = participants.flatMap((p) => {
      const team = p.kind === "team" ? p.id : p.teamId;
      if (!team) return [];
      const slot = taskAnswerSlot(task, r, order, team, p.kind === "team");
      return (p.kind === "team" ? slot === "team" : slot === "personal") ? [{ pid: p.id, value: example }] : [];
    });
    if (sample.length) return { label: "Гости отвечают", answers: sample };
  }
  if (automaticTask(task) || ((task.kind === "dance" || task.kind === "karaoke") && task.rate === "captains")) {
    return { label: "Пульт: показывает результат", change: autoJudge(session, content, answers) };
  }
  if (task.kind === "buzz") {
    return { label: r.buzz?.current ? "Пульт: «Верно»" : "Пульт: открывает очередь",
      change: updateTaskBuzz(session, content, answers, r.buzz?.current ? "right" : undefined) };
  }
  if (task.kind === "battle" && pair) {
    const pick = r.battleTally ? "split" : battleUsesVote(session, task, r, participants) ? undefined : pair[0];
    return { label: "Пульт: подводит итог батла", change: closeBattle(session, content, answers, participants, pick) };
  }
  return { label: "Пульт: «Засчитать»", change: judgeTurn(session, content, "accepted", answers) };
}

export const roulettePreview: PreviewDriver<RouletteContent> = (ctx) => {
  const { session, content, participants, answers } = ctx;
  const name = (pid: string) => session.leaderboard[pid]?.name ?? "Команда";
  switch (rouletteAction(session)) {
    case "openThemes":
      return { label: "Пульт: «Открыть выбор тем»", change: openThemes(session, participants) };
    case "toWheel": {
      const catalog = catalogThemes(content).map((t) => t.id);
      const need = themesNeeded(content);
      const teams = participants.filter((p) => p.kind === "team");
      const waiting = teams.findIndex((p) => !answers.some((a) => a.pid === p.id));
      if (waiting >= 0 && catalog.length > 0) {
        const team = teams[waiting]!;
        const themes = Array.from({ length: need }, (_, k) => catalog[(waiting * need + k) % catalog.length]!);
        return { label: "Капитан «" + name(team.id) + "» выбирает темы и жмёт «Подтвердить»", answers: [{ pid: team.id, value: { themes, confirmed: true } }] };
      }
      const sync = syncThemes(session, content, participants, answers);
      if (sync) return { label: "Экран: все команды готовы", change: sync };
      const plan = planWheel(session, content, participants, answers);
      return plan.ok ? { label: "Пульт: «К колесу» — колесо собрано", change: plan.change } : null;
    }
    case "spin": {
      const r = parseRouletteResult(session.state.result);
      if (!r.turn) return null;
      const answer = spinAnswer(session, answers);
      const themeId = themeOptions(r)[0];
      return answer
        ? { label: "Экран: колесо крутится", change: startSpin(session, content, answerSeed(answer), undefined, spinThemeOf(answer.value)) }
        : { label: "Капитан «" + name(r.turn.team) + "» запускает колесо",
          answers: [{ pid: r.turn.team, value: themeId ? { spin: true, themeId } : { spin: true } }] };
    }
    default: {
      if (session.state.stage === "podium") return null;
      const r = parseRouletteResult(session.state.result);
      if (r.mode === "spinning") return { label: "Экран: выпало задание", change: openSpunTask(session) };
      const task = currentTask(content, r);
      if (r.mode === "task" && task) return previewTask(ctx, r, task);
      if (r.mode === "judged") {
        const change = nextTurn(session, content, participants);
        return change ? { label: change.state?.stage === "podium" ? "Пульт: «Наградить»" : "Пульт: следующий ход", change } : null;
      }
      return null;
    }
  }
};
