import type { Tilt } from "./logic";

export type Vector = [number, number, number];
export type Reading = { signal: "hold" | "center" | "ready" | "offline"; gesture?: Tilt };
// Calibrate only upright. Opposite gravity conventions on different devices are normalized by the Y axis.
export class TiltReader {
  private anchor: Vector | null = null;
  private smooth: Vector | null = null;
  private held: Tilt | null = null;
  private armed = false;
  private last = -Infinity;
  private since = 0;
  private neutralSince: number | null = null;
  private samples: Vector[] = [];
  resetGate() {
    this.held = null;
    this.armed = false;
    this.neutralSince = null;
  }
  get live() {
    return !!this.anchor;
  }
  fresh(t: number) {
    return this.live && t - this.last < 500;
  }
  update(v: Vector, t: number): Reading {
    if (!v.every(Number.isFinite) || Math.hypot(...v) < 3 || t <= this.last) return { signal: "offline" };
    if (t - this.last > 300) {
      this.resetGate();
      this.samples = [];
      this.smooth = null;
    }
    this.last = t;
    if (!this.anchor) {
      if (Math.abs(v[1]) < 7 || Math.abs(v[0]) > 2 || Math.abs(v[2]) > 4 || Math.abs(Math.hypot(...v) - 9.81) > 1) {
        this.samples = [];
        return { signal: "hold" };
      }
      const first = this.samples[0];
      if (first && Math.hypot(v[0] - first[0], v[1] - first[1], v[2] - first[2]) > 0.85) this.samples = [];
      if (!this.samples.length) this.since = t;
      this.samples.push(v);
      if (t - this.since < 520 || this.samples.length < 7) return { signal: "hold" };
      this.anchor = v.map((_, i) => this.samples.reduce((a, b) => a + b[i]!, 0) / this.samples.length) as Vector;
      this.samples = [];
    }
    const p = (this.smooth = this.smooth ? (v.map((x, i) => 0.62 * this.smooth![i]! + 0.38 * x) as Vector) : v);
    const sign = Math.sign(this.anchor[1]);
    const x = (p[0] - this.anchor[0]) * sign,
      z = (p[2] - this.anchor[2]) * sign;
    const size = Math.max(Math.abs(x), Math.abs(z));
    if (size < 1.6) {
      this.held = null;
      this.neutralSince ??= t;
      if (t - this.neutralSince >= 90) this.armed = true;
    } else this.neutralSince = null;
    if (!this.armed) return { signal: "center" };
    if (size < 3.6 || Math.abs(Math.abs(x) - Math.abs(z)) < 1.1) {
      this.held = null;
      return { signal: "ready" };
    }
    const dir: Tilt = Math.abs(x) > Math.abs(z) ? (x > 0 ? "L" : "R") : z < 0 ? "T" : "F";
    if (this.held !== dir) {
      this.held = dir;
      this.since = t;
    }
    if (t - this.since < 115) return { signal: "ready" };
    this.resetGate();
    return { signal: "center", gesture: dir };
  }
}
