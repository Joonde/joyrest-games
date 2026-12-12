import type { Hero } from "./types";
// Coordinates are shared by the cut-out and the rendered player. Draw once per pose, then move with CSS.
export function plate(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  hero: Hero,
  target: number,
  choice?: number,
  example = false,
) {
  const w = 820,
    h = 610,
    ctx = canvas.getContext("2d")!;
  const joy = hero === "joy",
    miss = choice !== undefined && choice !== target;
  const trim = miss ? "#ff9781" : choice !== undefined && !example ? "#61ffb0" : joy ? "#ffe09a" : "#76fafa";
  const panel = (
    a: number,
    b: number,
    x: number,
    y: number,
    r: number,
    fill: string | CanvasGradient,
    border?: string,
  ) => {
    ctx.beginPath();
    ctx.roundRect(a, b, x, y, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = border;
      ctx.stroke();
    }
  };
  const line = (x: number, y: number, u: number, v: number, col: string, t: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
    ctx.lineWidth = t;
    ctx.strokeStyle = col;
    ctx.stroke();
  };
  const grad = ctx.createLinearGradient(80, 0, 690, h);
  grad.addColorStop(0, joy ? "#bd5269" : "#057a9c");
  grad.addColorStop(0.52, joy ? "#8e3d83" : "#334fa5");
  grad.addColorStop(1, joy ? "#522795" : "#48298b");
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  panel(0, 0, w, h, 34, grad);
  ctx.clip();
  const wash = ctx.createRadialGradient(w / 2, h * 0.85, 10, w / 2, h * 0.68, 490);
  wash.addColorStop(0, joy ? "#ffb366a3" : "#7bfff595");
  wash.addColorStop(1, "#13112f20");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);
  for (let y = -1; y < 7; y++)
    for (let x = -1; x < 8; x++) {
      const a = 104 * x + 47,
        b = 104 * y + 45;
      panel(a, b, 101, 101, 6, (x + y) % 2 ? "#0505290d" : "#ddddff06", "#12163930");
      line(a + 6, b + 1, a + 95, b + 1, "#ffffff24", 2);
    }
  // Recessed rails, alignment marks and motion arrows.
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(side, 1);
    panel(368, -243, 21, 486, 10, "#180f3980", "#eefaff33");
    for (let i = 0; i < 6; i++) panel(374, -232 + i * 79, 9, 71, 5, trim);
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.scale(1, dir);
      line(186, 278, 343, 278, trim, 6);
      line(89, 278, 157, 278, "#fff9", 3);
      for (let j = 0; j < 4; j++) line(328 - 17 * j, 248, 339 - 17 * j, 227, "#ffffff66", 7);
      ctx.restore();
    }
    for (let i = 0; i < 2; i++) {
      const x = 313 + i * 30;
      line(x, -32, x - 21, 0, "#ffffff8a", 9);
      line(x - 21, 0, x, 32, "#ffffff8a", 9);
    }
    ctx.restore();
  }
  const layer = document.createElement("canvas");
  layer.width = w;
  layer.height = h;
  const c = layer.getContext("2d")!;
  function draw(place: CanvasRenderingContext2D, id: number, x = 0, y = 0) {
    place.drawImage(img, (id % 5) * 436, Math.floor(id / 5) * 488, 436, 488, 151 + x, 15 + y, 518, 580);
  }
  const mask = document.createElement("canvas");
  mask.width = 518;
  mask.height = 580;
  draw(mask.getContext("2d")!, target, -151, -15);
  function shape(d: number, color?: string) {
    c.globalCompositeOperation = "source-over";
    c.clearRect(0, 0, w, h);
    c.drawImage(mask, 151, 15);
    for (let i = 0; i < 16; i++) {
      const t = (i * Math.PI) / 8;
      c.drawImage(mask, 151 + Math.round(d * Math.cos(t)), 15 + Math.round(d * Math.sin(t)));
    }
    if (color) {
      c.globalCompositeOperation = "source-in";
      c.fillStyle = color;
      c.fillRect(0, 0, w, h);
    }
  }
  shape(20, trim);
  ctx.shadowBlur = 28;
  ctx.shadowColor = trim;
  ctx.drawImage(layer, 0, 0);
  ctx.shadowBlur = 0;
  shape(14, "#161832");
  ctx.drawImage(layer, 0, 0);
  shape(10);
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(layer, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  if (choice !== undefined) {
    draw(ctx, choice);
    if (miss) {
      // Only tint the overlap. The negative space still shows how to correct the pose.
      const overflow = document.createElement("canvas");
      overflow.width = w;
      overflow.height = h;
      const o = overflow.getContext("2d")!;
      draw(o, choice);
      o.globalCompositeOperation = "destination-out";
      o.drawImage(layer, 0, 0);
      o.globalCompositeOperation = "source-in";
      o.fillStyle = "#ff382aca";
      o.fillRect(0, 0, w, h);
      ctx.shadowColor = "#ff3300";
      ctx.shadowBlur = 14;
      ctx.drawImage(overflow, 0, 0);
      ctx.shadowBlur = 0;
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#ffe6cb";
      ctx.beginPath();
      ctx.moveTo(90, 73);
      ctx.lineTo(130, 113);
      ctx.moveTo(130, 73);
      ctx.lineTo(90, 113);
      ctx.stroke();
    } else if (!example) {
      for (let i = 0; i < 36; i++) {
        ctx.save();
        ctx.translate(i % 2 ? 70 + ((i * 73) % 131) : 748 - ((i * 73) % 131), 52 + ((i * 167) % 490));
        ctx.rotate(i * 2.3);
        ctx.fillStyle = ["#ffb457", "#ff92c7", "#f8fbff", "#8effcc"][i % 4]!;
        ctx.fillRect(-4, -10, 8, 19);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}
