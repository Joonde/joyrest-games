import { useEffect, useRef } from "react";
import { playSound, stopFragment } from "../../components/live/sound";
import { preloadTrack, useFragment } from "../../components/music/useFragment";
import type { Session } from "../../data/types";
import type { RouletteTask } from "./content";
import type { RouletteResult } from "./logic";

export function useTaskMusic(session: Session, task: RouletteTask | undefined, result: RouletteResult) {
  const { phase, stage, startedAt, step } = session.state;
  const clip = task?.clip;
  const answer = task?.answerMusic;
  const enabled = phase === "playing" && !session.state.slide && !session.state.peek;
  const judged = enabled && result.mode === "judged" ? result.judged?.decision ?? null : null;
  const won = judged === "accepted";
  const playingTask = enabled && result.mode === "task" && (stage === "question" || Boolean(result.pause)) &&
    !result.choosingOpponent && !result.battleTally && task?.video.source === "none";
  const outro = won ? answer : null;
  const chorus = won && !outro && clip?.trackId && clip.chorusStart !== null ? clip : null;
  const trackId = outro?.trackId ?? (chorus || playingTask ? clip?.trackId ?? null : null);
  const scope = `${session.id}:${session.program?.index ?? 0}:${step}`;
  const playKey = trackId ? `${scope}:${won ? "answer" : startedAt}` : null;
  const decisionKey = judged ? `${scope}:${judged}` : null;
  const before = useRef(decisionKey);

  useEffect(() => {
    preloadTrack(clip?.trackId);
    preloadTrack(answer?.trackId);
  }, [clip?.trackId, answer?.trackId]);

  useFragment(trackId, outro?.start ?? chorus?.chorusStart ?? clip?.start ?? 0, outro?.length ?? chorus?.chorusLength ?? clip?.length ?? 0, playKey, {
    options: { fadeIn: outro?.fadeIn ?? clip?.fadeIn ?? 0, fadeOut: outro?.fadeOut ?? clip?.fadeOut ?? 0 },
    chorus: chorus?.join,
    paused: playingTask && Boolean(result.pause || result.buzz?.current),
  });

  useEffect(() => {
    if (before.current !== decisionKey && decisionKey && !trackId) {
      if (judged === "accepted") playSound("correct");
      if (judged === "rejected") playSound("wrong");
    }
    before.current = decisionKey;
  }, [decisionKey, judged, trackId]);

  useEffect(() => () => stopFragment(), []);
}
