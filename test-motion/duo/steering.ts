export type Tilt = "off" | "waiting" | "ready" | "lost" | "denied";
type Point = { x: number; y: number; at: number };
export class Steering {
  private samples: Point[] = [];
  private zero?: number;
  private x = 0;
  lane = 1;
  last = -Infinity;
  record(x: number, y: number, at: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(y) < 4 || at <= this.last) return;
    if (at - this.last > 420) this.samples = [];
    this.last = at;
    const val = x * Math.sign(y);
    if (this.zero === undefined) {
      if (Math.abs(x) > 1.9 || Math.abs(y) < 7 || Math.abs((this.samples[0]?.x ?? val) - val) > 0.7) {
        this.samples = [];
        return;
      }
      this.samples.push({ x: val, y, at });
      if (at - this.samples[0]!.at >= 550 && this.samples.length >= 7)
        this.zero = this.samples.reduce((sum, p) => sum + p.x, 0) / this.samples.length;
      return;
    }
    this.x = 0.55 * this.x + 0.45 * (val - this.zero);
    if (this.x > 2.65) this.lane = 0;
    else if (this.x < -2.65) this.lane = 2;
    else if (Math.abs(this.x) < 1.55) this.lane = 1;
  }
  state(at: number): Tilt {
    if (this.zero === undefined) return "waiting";
    return at - this.last > 450 ? "lost" : "ready";
  }
}
