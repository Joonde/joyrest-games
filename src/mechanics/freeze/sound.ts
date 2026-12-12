import { arrange } from "./arrangement";
import { useEffect, useRef, useState } from "react";
import { clock } from "../../data";
import { grace, hold, prep, timeline, type Round } from "./logic";
// Original synthesized parts. All voices are scheduled on the hall clock and cut at the stop cue.
const patterns = [
  [0, 7, 12, 10, 7, 3, 7, 5],
  [0, 4, 7, 12, 11, 7, 4, 2],
  [0, 3, 7, 10, 12, 7, 5, 3],
  [0, 7, 0, 12, 10, 7, 3, 5],
  [0, 12, 10, 7, 5, 10, 7, 3],
];
export function useBeat(r: Round | null, startedAt: number | null, step: number, preview: boolean) {
  const context = useRef<AudioContext | null>(null);
  const [audible, set] = useState(false);
  const toggle = async () => {
    if (audible) {
      set(false);
      return;
    }
    try {
      const a = (context.current ??= new AudioContext());
      await a.resume();
      set(a.state === "running");
    } catch {
      set(false);
    }
  };
  useEffect(
    () => () => {
      void context.current?.close();
      context.current = null;
    },
    [],
  );
  const live = r?.phase === "play";
  useEffect(() => {
    const a = context.current;
    if (!a || !audible || !r || !live || startedAt === null || preview) return;
    const { clip, duration, stops } = timeline(r);
    const channel = a.createGain();
    channel.gain.value = 0.56;
    channel.connect(a.destination);
    const start = a.currentTime + (startedAt + prep - Date.now() - clock.offset()) / 1000;
    const note = (t: number, d: number, f: number, g: number, type: OscillatorType = "sine", decay = false) => {
      const at = start + t;
      if (at < a.currentTime || d < 0.018) return;
      const o = a.createOscillator(),
        v = a.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f, at);
      if (decay) o.frequency.exponentialRampToValueAtTime(46, at + d * 0.64);
      v.gain.setValueAtTime(0.0001, at);
      v.gain.exponentialRampToValueAtTime(g, at + 0.008);
      v.gain.exponentialRampToValueAtTime(0.0001, at + d);
      o.connect(v);
      v.connect(channel);
      o.start(at);
      o.stop(at + d + 0.01);
    };
    if (r.settings.dance) {
      arrange(r, note);
      return () => channel.disconnect();
    }
    const bpm = clip.bpm,
      sixteenth = 15 / bpm,
      index = (r.settings.first + r.number - 1) % patterns.length;
    const pattern = patterns[index]!,
      root = [110, 131, 98, 123.47, 110][index]!;
    let k = 0,
      from = 0;
    for (let i = 0; i < 3; i++) note(-3 + i, 0.1, 550 + i * 110, 0.13);
    for (const ms of [...stops, duration]) {
      const end = ms / 1000;
      for (let j = 0; from + j * sixteenth < end - 0.008; j++, k++) {
        const t = from + j * sixteenth,
          left = end - t,
          key = pattern[Math.floor(k / 2) % 8]!,
          f = root * 2 ** (key / 12);
        if (k % 4 === 0) note(t, Math.min(0.2, left), 175, 0.68, "sine", true);
        if (k % 8 === 4) note(t, Math.min(0.115, left), 355, 0.24, "triangle", true);
        if (k % 2 === 0) note(t, Math.min(0.08, left), k % 4 === 2 ? 3900 : 2900, 0.054, "triangle");
        if (k % 4 === 0 || k % 8 === 3) note(t, Math.min(0.23, left), f / 2, 0.32, "triangle");
        if (k % 2 === 0 || (index === 2 && k % 8 === 5))
          note(t, Math.min(0.23, left), f * (k % 4 === 2 ? 4 : 2), 0.145, index === 1 ? "sine" : "triangle");
        if (k % 8 === 2) note(t, Math.min(0.19, left), f * 3, 0.085);
      }
      if (ms !== duration) {
        note(end, 0.125, 930, 0.32);
        note(end + 0.135, 0.14, 690, 0.26);
        from = end + (grace + hold) / 1000;
        note(from, 0.135, 1200, 0.2);
      }
    }
    for (const [i, f] of [523, 659, 784].entries()) note(duration / 1000 + i * 0.11, 0.3, f, 0.23);
    return () => {
      channel.disconnect();
    };
  }, [step, startedAt, audible, live, preview]);
  return { audible, toggle };
}
