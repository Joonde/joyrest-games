import { grace, hold, timeline, type Round } from "./logic";
export type Voice = (
  t: number,
  duration: number,
  hz: number,
  level: number,
  type?: OscillatorType,
  decay?: boolean,
) => void;
// Short synth-pop arrangement. The rhythm is indexed by musical time, so that a stop
// in the middle of a beat doesn't move the next downbeat relative to the avatar.
export function arrange(r: Round, note: Voice) {
  const { clip, stops, duration } = timeline(r);
  const beat = 60 / clip.bpm,
    sixteenth = beat / 4;
  const index = (r.settings.first + r.number - 1) % 5;
  const base = [110, 98, 123.47, 116.54, 130.81][index]!;
  const chords = [
    [0, 3, 7, 10],
    [-4, 0, 3, 7],
    [3, 7, 10, 14],
    [-2, 2, 5, 10],
  ];
  const tune = [7, 10, 12, 15, 14, 12, 10, 7, 3, 7, 10, 12, 15, 12, 10, 7];
  const hz = (semitones: number) => base * 2 ** (semitones / 12);
  let start = 0,
    stopped = 0,
    k = 0;
  for (let i = 0; i < 3; i++) note(-3 + i, 0.12, 550 + i * 110, 0.13);
  for (const limit of [...stops, duration]) {
    const end = limit / 1000;
    for (; stopped + k * sixteenth < end - 0.0001; k++) {
      const t = stopped + k * sixteenth;
      if (t < start - 0.0001) continue;
      const left = end - t,
        j = k % 16,
        bar = Math.floor(k / 16);
      const chord = chords[(bar + index) % 4]!;
      const add = (n: number, d: number, g: number, type: OscillatorType = "sine") =>
        note(t, Math.min(left, d), hz(n), g, type);
      if (k % 4 === 0) note(t, Math.min(left, 0.26), 155, 0.64, "sine", true);
      if (k % 8 === 4) {
        note(t, Math.min(0.128, left), 370, 0.19, "triangle", true);
        note(t, Math.min(0.084, left), 1550, 0.066, "triangle");
      }
      if (k % 2 === 0 || (j === 15 && bar % 2 === 1))
        note(t, Math.min(0.084, left), k % 4 === 2 ? 4970 : 3800, k % 4 === 2 ? 0.049 : 0.023, "triangle");
      if ([0, 3, 6, 8, 11, 14].includes(j)) add(chord[0]! - 12 + (j === 11 ? 12 : 0), beat * 0.8, 0.3, "triangle");
      if ([2, 6, 10, 14].includes(j)) for (const n of chord) add(n + 12, beat * 0.68, 0.099, "triangle");
      if ([0, 3, 6, 8, 10, 14].includes(j)) {
        const pitch = tune[(bar * 3 + Math.floor(j / 2) + index * 2) % 16]!;
        add(pitch + 12, beat * 0.85, 0.15);
        add(pitch + 24, beat * 0.49, 0.04, "triangle");
      }
    }
    if (limit !== duration) {
      note(end, 0.14, 930, 0.33);
      note(end + 0.135, 0.14, 690, 0.26);
      stopped += (grace + hold) / 1000;
      start = end + (grace + hold) / 1000;
      note(start, 0.12, 1200, 0.17);
    }
  }
  for (const [i, f] of [523, 659, 784].entries()) note(duration / 1000 + i * 0.11, 0.3, f, 0.23);
}
