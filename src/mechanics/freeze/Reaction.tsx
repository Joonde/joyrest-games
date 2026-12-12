import { useEffect, useState } from "react";
import joy from "./joy-moods.webp";
import iskra from "./iskra-moods.webp";

const sheets = { joy, iskra };
export const emotions = ["Сосредоточенность", "Удивление", "Радость", "Досада", "Поддержка"] as const;
export type Mood = 0 | 1 | 2 | 3 | 4;
// Each clip starts with the same neutral face. Rewind to that pose before changing tracks.
export function reactionAt(mood: Mood, elapsed: number, recover: boolean): [Mood, number] {
  const advance = (id: Mood, t: number): [Mood, number] => [id, Math.min(8, Math.floor(t / 48))];
  const back = (id: Mood, t: number): [Mood, number] => [id, Math.max(0, 8 - Math.floor(t / 34))];
  if (recover && mood === 3) {
    if (elapsed < 535) return advance(1, elapsed);
    if (elapsed < 820) return back(1, elapsed - 535);
    if (elapsed < 1590) return advance(3, elapsed - 820);
    if (elapsed < 1870) return back(3, elapsed - 1590);
    return advance(4, elapsed - 1870);
  }
  return advance(mood, elapsed);
}
export function Reaction({
  hero,
  mood,
  recover = false,
  still = false,
}: {
  hero: keyof typeof sheets;
  mood: Mood;
  recover?: boolean;
  still?: boolean;
}) {
  const [tick, set] = useState(still ? 3000 : 0);
  useEffect(() => {
    if (still || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      set(3000);
      return;
    }
    set(0);
    let raf = 0,
      dead = false;
    const picture = new Image();
    picture.onload = () => {
      if (dead) return;
      const start = performance.now();
      const step = () => {
        const t = performance.now() - start;
        set(t);
        if (t < (recover ? 2280 : 400)) raf = requestAnimationFrame(step);
      };
      step();
    };
    picture.src = sheets[hero];
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
    };
  }, [hero, mood, still, recover]);
  const [row, x] = reactionAt(mood, still ? 3000 : tick, recover);
  return (
    <span
      aria-label={emotions[row]}
      role="img"
      className="jr-reaction"
      data-mood={row}
      style={{
        display: "block",
        width: "100%",
        aspectRatio: "1",
        backgroundImage: "url(" + sheets[hero] + ")",
        backgroundSize: "900% 500%",
        backgroundPosition: x * 12.5 + "% " + row * 25 + "%",
        backgroundRepeat: "no-repeat",
      }}
    />
  );
}
