import { grace, hold, type Mark } from "./logic";
export type V = [number, number, number];
const norm = (a: V) => Math.hypot(...a);
const diff = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const valid = (v: (number | null | undefined)[]): v is V => v.length === 3 && v.every(Number.isFinite);
// Estimate noise only while the phone is held still. Freeze the threshold until the next calibration.
export class Sensor {
  private previous?: V;
  private history: number[] = [];
  private since = 0;
  last = -Infinity;
  limit = 0;
  level = 0;
  get ready() {
    return this.limit > 0;
  }
  fresh(t: number) {
    return this.ready && t - this.last < 270;
  }
  feed(e: DeviceMotionEvent, t: number) {
    const g = e.accelerationIncludingGravity,
      a = e.acceleration,
      r = e.rotationRate;
    const v = [g?.x, g?.y, g?.z],
      rot = [r?.alpha, r?.beta, r?.gamma],
      acc = [a?.x, a?.y, a?.z];
    if (!valid(v) || norm(v) < 1 || t <= this.last) return null;
    const gap = t - this.last > 250;
    const drift = gap || !this.previous ? 0 : diff(v, this.previous) * Math.min(4, 70 / (t - this.last));
    const level = Math.max(valid(acc) ? norm(acc) : 0, valid(rot) ? norm(rot) / 21 : 0, drift);
    this.previous = v;
    this.last = t;
    this.level = level;
    if (!this.ready) {
      if (gap || level > 1.3 || Math.abs(norm(v) - 9.81) > 1) {
        this.history = [];
        return null;
      }
      if (!this.history.length) this.since = t;
      this.history.push(level);
      if (t - this.since >= 720 && this.history.length >= 10) {
        const a = this.history.sort((x, y) => x - y);
        this.limit = Math.max(1.65, Math.min(3.2, (a[Math.floor(a.length * 0.9)] ?? 0) * 3 + 0.4));
        this.history = [];
      }
    }
    return this.ready ? level >= this.limit : null;
  }
}
// A mark is valid only with samples before and throughout the stop. One spike is ignored.
export class Attempt {
  private windows: {
    start: number;
    stop: number;
    last: number;
    first: number;
    seen: number;
    on: number;
    moved: boolean;
    fault: boolean;
    bad: boolean;
  }[];
  constructor(
    stops: number[],
    private tap = false,
  ) {
    this.windows = stops.map((stop, i) => ({
      start: i === 0 ? 0 : stops[i - 1]! + grace + hold,
      stop,
      first: Infinity,
      last: -Infinity,
      seen: 0,
      on: -1,
      moved: false,
      fault: false,
      bad: false,
    }));
  }
  interrupt(t: number) {
    for (const w of this.windows) if (t >= w.start && t < w.stop + grace + hold) w.fault = true;
  }
  feed(t: number, active: boolean) {
    const w = this.windows.find((x) => t >= x.start && t < x.stop + grace + hold);
    if (!w) return;
    if (!this.tap) {
      if (w.last !== -Infinity && t - w.last > 270) w.fault = true;
      w.first = Math.min(w.first, t);
      if (w.last !== -Infinity && t - w.last > 130) w.on = -1;
      w.last = t;
    }
    if (t >= w.stop && t < w.stop + grace) {
      w.on = -1;
      return;
    }
    const checking = t >= w.stop + grace;
    if (checking) w.seen++;
    if (!active) {
      w.on = -1;
      return;
    }
    if (w.on < 0 || (checking && w.on < w.stop + grace)) w.on = t;
    if (this.tap || t - w.on >= 100) {
      if (checking) w.bad = true;
      else w.moved = true;
    }
  }
  marks(): Mark[] {
    return this.windows.map((w) => {
      if (w.fault || (!this.tap && (w.first > w.start + 300 || w.last < w.stop + grace + hold - 270 || w.seen < 10)))
        return "lost";
      return !w.moved ? "still" : w.bad ? "moved" : "hit";
    });
  }
}
