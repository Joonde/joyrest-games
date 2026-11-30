// Предпросмотр в конструкторе: выбор тем, ходы команд и награждение.
import type { PreviewDriver } from "../preview";
import { catalogThemes, type RouletteContent } from "./content";
import { openThemes, parseRouletteResult, planWheel, rouletteAction, syncThemes, themesNeeded } from "./logic";
import { answerSeed } from "./spin";
import { judgeTurn, nextTurn, openSpunTask, spinAnswer, startSpin, startTurnTask } from "./turn";

export const roulettePreview: PreviewDriver<RouletteContent> = ({ session, content, participants, answers }) => {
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
      return answer
        ? { label: "Экран: колесо крутится", change: startSpin(session, content, answerSeed(answer)) }
        : { label: "Капитан «" + name(r.turn.team) + "» запускает колесо", answers: [{ pid: r.turn.team, value: { spin: true } }] };
    }
    default: {
      const r = parseRouletteResult(session.state.result);
      if (session.state.stage === "podium") return null;
      if (r.mode === "spinning") return { label: "Экран: выпало задание", change: openSpunTask(session) };
      if (r.mode === "task" && session.state.stage === "ready") return { label: "Пульт: «Старт»", change: startTurnTask(session, content) };
      if (r.mode === "task") return { label: "Пульт: «Засчитать»", change: judgeTurn(session, content, "accepted", answers) };
      if (r.mode === "judged") {
        const change = nextTurn(session, content, participants);
        return change ? { label: change.state?.stage === "podium" ? "Пульт: «Наградить»" : "Пульт: следующий ход", change } : null;
      }
      return null;
    }
  }
};
