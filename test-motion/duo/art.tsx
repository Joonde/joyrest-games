import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Hero, Frame } from "./types";
const asset = (hero: Hero, key: string) => "/motion/duo/" + hero + "-" + key + ".webp";
export const poses = (h: Hero) => asset(h, "poses");
export function Figure({ hero, n = 1, className = "" }: { hero: Hero; n?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={"figure " + className}
      style={{
        backgroundImage: "url(" + poses(hero) + ")",
        backgroundPosition: (n % 5) * 25 + "% " + (Math.floor(n / 5) * 100) / 3 + "%",
      }}
    />
  );
}
const spark = (x: number, y: number, r: number) => (
  <i key={x} className="star" style={{ left: x + "%", top: y + "%", width: r + "%" }} />
);
export function Shine() {
  return (
    <>
      <div className="halo" />
      <div className="ground" />
      {spark(14, 32, 5)}
      {spark(82, 12, 4)}
      {spark(78, 75, 6)}
      {spark(22, 81, 3)}
    </>
  );
}
export function Poster({ hero, wall }: { hero: Hero; wall: boolean }) {
  return (
    <div className="poster">
      <Shine />
      <Figure key={hero} hero={hero} n={wall ? 2 : hero === "joy" ? 12 : 13} className="lead" />
    </div>
  );
}
function Wall({ f, progress, pick }: { f: Frame; progress: number; pick?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, fail] = useState(false);
  const url = poses(f.hero),
    n = f.target!;
  useEffect(() => {
    const im = new Image();
    let stopped = false;
    fail(false);
    im.onload = () => {
      if (stopped || !ref.current) return;
      const c = ref.current,
        ctx = c.getContext("2d")!,
        w = c.width,
        h = c.height;
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "#245b81");
      g.addColorStop(0.4, "#264998");
      g.addColorStop(1, "#412688");
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#a5ceff31";
      ctx.lineWidth = 2;
      for (let i = 0; i < Math.max(w, h); i += 60) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, h);
        ctx.moveTo(0, i);
        ctx.lineTo(w, i);
        ctx.stroke();
      }
      const shape = (d: number, col?: string) => {
        const copy = document.createElement("canvas");
        copy.width = w;
        copy.height = h;
        const a = copy.getContext("2d")!;
        for (let i = 0; i < 24; i++) {
          const t = (i * Math.PI) / 12;
          a.drawImage(
            im,
            (n % 5) * 436,
            Math.floor(n / 5) * 488,
            436,
            488,
            Math.round(142 + d * Math.cos(t)),
            Math.round(5 + d * Math.sin(t)),
            536,
            600,
          );
        }
        if (col) {
          a.globalCompositeOperation = "source-in";
          a.fillStyle = col;
          a.fillRect(0, 0, w, h);
        }
        ctx.globalCompositeOperation = col ? "source-over" : "destination-out";
        ctx.drawImage(copy, 0, 0);
        ctx.globalCompositeOperation = "source-over";
      };
      shape(18, "#8afbde");
      shape(11);
    };
    im.onerror = () => fail(true);
    im.src = url;
    return () => {
      stopped = true;
    };
  }, [url, n]);
  return (
    <div className="tunnel">
      <div className="wall" style={{ "--p": progress } as CSSProperties}>
        <canvas ref={ref} width={820} height={610} aria-label="Вырез в стене" />
        {progress === 1 && pick !== undefined && pick >= 0 && <Figure n={pick} hero={f.hero} />}
      </div>
      {failed && <span className="problem">Вырез не загрузился. Повторите стену.</span>}
    </div>
  );
}
function Movie({ f, time }: { f: Frame; time: number }) {
  const src = asset(f.hero, f.art!);
  const [state, set] = useState("wait");
  useEffect(() => {
    const img = new Image();
    let on = true;
    img.onload = () => {
      if (on) set("ok");
    };
    img.onerror = () => {
      if (on) set("error");
    };
    img.src = src;
    return () => {
      on = false;
    };
  }, [src]);
  const i = Math.floor((Math.max(time, 0) / 1000) * 12) % 60;
  return (
    <div className="movie">
      <Shine />
      {state === "ok" ? (
        <div
          className="clip"
          aria-label="Пантомима"
          style={{
            backgroundImage: "url(" + src + ")",
            backgroundPosition: ((i % 10) * 100) / 9 + "% " + Math.floor(i / 10) * 20 + "%",
          }}
        />
      ) : (
        <span className="problem">
          {state === "error" ? "Сцена не загрузилась. Повторите раунд." : "Загружаем сцену…"}
        </span>
      )}
    </div>
  );
}
export function Board({ f, now, pick }: { f: Frame; now: number; pick?: number }) {
  const t = now - f.from,
    d = f.until - f.from,
    p = Math.min(1, Math.max(0, t / d));
  const wall = f.game === "wall",
    live = f.phase === "play";
  return (
    <section className={"board " + (live ? "" : "hold")}>
      {wall ? <Wall f={f} progress={p} pick={pick} /> : <Movie f={f} time={live ? t : Math.min(d, t)} />}
      {live && t < 0 && (
        <div className="prepare">
          <b>{Math.ceil(-t / 1000)}</b>
          <span>Приготовьтесь</span>
        </div>
      )}
      {live && t >= 0 && (
        <div className="clock">
          <span>{wall ? "До стены" : f.kind}</span>
          <b>{Math.ceil(Math.max(0, d - t) / 1000)} с</b>
        </div>
      )}
      {live && (
        <div className="bar">
          <i style={{ transform: "scaleX(" + (1 - p) + ")" }} />
        </div>
      )}
    </section>
  );
}
