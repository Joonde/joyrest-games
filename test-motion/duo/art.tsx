import { plate } from "./plate";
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
export function Wall({
  hero,
  target,
  progress,
  choice,
  example = false,
}: {
  hero: Hero;
  target: number;
  progress: number;
  choice?: number;
  example?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, fail] = useState(false);
  const url = poses(hero);
  useEffect(() => {
    const im = new Image();
    let stopped = false;
    fail(false);
    im.onload = () => {
      if (!stopped && ref.current) {
        plate(ref.current, im, hero, target, choice, example);
        ref.current.dataset.pose = String(target);
      }
    };
    im.onerror = () => {
      if (!stopped) fail(true);
    };
    im.src = url;
    return () => {
      stopped = true;
    };
  }, [url, hero, target, choice, example]);
  const state =
    example && choice !== undefined ? "example" : choice === undefined ? "wait" : choice === target ? "win" : "miss";
  return (
    <div className={"tunnel " + hero + " " + state}>
      <div className="wall" style={{ "--p": progress } as CSSProperties}>
        <canvas
          ref={ref}
          width={820}
          height={610}
          aria-label={
            state === "example"
              ? "Верная поза"
              : state === "miss"
                ? "Красным выделены части позы за пределами выреза"
                : state === "win"
                  ? "Поза совпала с вырезом"
                  : "Вырез в стене"
          }
        />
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
      {wall ? (
        <Wall
          hero={f.hero}
          target={f.target!}
          progress={p}
          example={f.role === "screen" || f.role === "host"}
          choice={
            f.phase === "result"
              ? f.role === "screen" || f.role === "host"
                ? f.target
                : pick !== undefined && pick >= 0
                  ? pick
                  : undefined
              : undefined
          }
        />
      ) : (
        <Movie f={f} time={live ? t : Math.min(d, t)} />
      )}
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
