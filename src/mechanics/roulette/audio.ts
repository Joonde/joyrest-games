import type { Session } from "../../data/types";
import type { RouletteContent, RouletteTask } from "./content";
import { parseRouletteResult, type RouletteResult } from "./logic";
import { currentTask } from "./turn";

type TaskAudio = "video" | "question" | "answer" | "chorus";

export function taskAudioOf(session: Session, task: RouletteTask | undefined, result: RouletteResult): TaskAudio | null {
  const { phase, stage, slide, peek } = session.state;
  if (!task || phase !== "playing" || slide || peek) return null;
  if (result.mode === "judged" && result.judged?.decision === "accepted") {
    if (task.answerMusic?.trackId) return "answer";
    if (task.clip.trackId && task.clip.chorusStart !== null) return "chorus";
  }
  if (result.mode !== "task" || result.choosingOpponent || result.choosingRisk || result.battleTally) return null;
  if (task.video.source !== "none") return "video";
  return task.clip.trackId && (stage === "question" || result.pause) ? "question" : null;
}

export function rouletteTakesAudio(session: Session, content: RouletteContent): boolean {
  const { phase, slide, peek } = session.state;
  if (phase !== "playing" || slide || peek) return false;
  const result = parseRouletteResult(session.state.result);
  return result.mode === "spinning" || taskAudioOf(session, currentTask(content, result), result) !== null;
}
