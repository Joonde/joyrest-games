import { useEffect, useState } from "react";
import { catalogThemes, type RouletteContent } from "../content";
import { spinOutcome, randomSeed, wheelRotation, type SpinOutcome } from "../spin";
import { WheelFace } from "../WheelFace";

export function WheelPreview({ content }: { content: RouletteContent }) {
  const [reduce, setReduce] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [spin, setSpin] = useState<SpinOutcome | null>(null);
  const [angle, setAngle] = useState(0);
  const sectors = catalogThemes(content).map((theme) => theme.id);
  const sectorKey = sectors.join(",");

  useEffect(() => {
    setSpin(null);
    setAngle(0);
  }, [sectorKey, content.skin, content.pointer, content.spinSeconds]);

  useEffect(() => {
    if (!spin) return;
    if (reduce) {
      setAngle(spin.angle);
      setSpin(null);
      return;
    }
    const start = performance.now();
    let frame = 0;
    function tick(now: number) {
      if (!spin) return;
      setAngle(wheelRotation(spin, now - start));
      if (now - start < spin.durationMs) frame = requestAnimationFrame(tick);
      else setSpin(null);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [spin, reduce]);

  return (
    <div className="fr-editor__fields fr-editor__wheel-preview">
      {sectors.length > 0 ? <WheelFace content={content} sectors={sectors} angle={angle} />
        : <p className="muted small">Добавьте активные темы и задания, чтобы увидеть секторы.</p>}
      <label className="fr-editor__check"><input type="checkbox" checked={reduce} onChange={(e) => setReduce(e.target.checked)} /> Проверить без анимации</label>
      <button type="button" className="btn btn--secondary" disabled={sectors.length < 3 || Boolean(spin)} onClick={() => {
        setSpin(spinOutcome(content, { sectors, played: {}, extra: false, lastRarity: null }, randomSeed()));
      }}>Проверить вращение</button>
    </div>
  );
}
