import { registerMotionParty, partyArt } from "./motionParty";
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";

const host = "test.games.joy-rest.ru";
const token = () => randomBytes(24).toString("base64url");
type Description = { type: "offer" | "answer"; sdp: string };
type Room = {
  token: string;
  until: number;
  mode: number;
  owner: string;
  pin?: string;
  client?: string;
  offer?: Description;
  answer?: Description;
};
function description(value: unknown, type: Description["type"]): Description | undefined {
  const x = value as Partial<Description> | null;
  if (x?.type === type && typeof x.sdp === "string" && x.sdp.startsWith("v=0") && x.sdp.length < 50_000)
    return { type, sdp: x.sdp };
}
const assets = new Map([
  ["", "start.html"],
  ["/", "start.html"],
  ["/memory", "memory.html"],
  ["/freeze", "freeze.html"],
  ["/wall", "duo.html"],
  ["/look", "look.html"],
  ["/mime", "duo.html"],
  ["/camera", "index.html"],
  ["/qr.js", "qr.js"],
  ["/pose.task", "pose.task"],
  ["/vision_bundle.mjs", "vision_bundle.mjs"],
]);
for (const hero of ["joy", "iskra"])
  for (const sheet of partyArt) {
    const name = hero + "-" + sheet + ".webp";
    assets.set("/duo/" + name, "duo/" + name);
  }
for (const hero of ["neon", "iskra", "joy"]) {
  for (const motion of [0, 1, 2, ...(hero === "neon" ? [] : ["d0", "d1", "d2", "d3", "d4", "d5", "moods"])]) {
    const file = hero + "-" + motion + ".webp";
    assets.set("/" + file, file);
  }
}
for (const name of ["vision_wasm_internal", "vision_wasm_module_internal"]) {
  for (const ext of ["js", "wasm"]) {
    const file = "wasm/" + name + "." + ext;
    assets.set("/" + file, file);
  }
}
for (const name of ["DIJKSTRA-LICENSE", "FONT-LICENSE", "MP-LICENSE", "MP-NOTICE", "QRCODE-LICENSE"])
  assets.set("/" + name + ".txt", name + ".txt");
const types: Record<string, string> = {
  webp: "image/webp",
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  mjs: "text/javascript",
  wasm: "application/wasm",
  txt: "text/plain; charset=utf-8",
};
const csp =
  "default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// Обмен только описаниями соединения. Видео не проходит через приложение.
export function registerMotionLab(app: FastifyInstance, dir: string) {
  registerMotionParty(app);
  const rooms = new Map<string, Room>();
  const prune = () => {
    for (const [k, v] of rooms) if (Date.now() >= v.until) rooms.delete(k);
  };
  const timer = setInterval(prune, 5000).unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    rooms.clear();
  });
  for (const [url, file] of assets) {
    app.get("/motion" + url, async (req, reply) => {
      const path = join(dir, file);
      if (req.headers.host !== host || !existsSync(path)) return reply.code(404).send();
      return reply
        .headers({
          "Cache-Control": file.endsWith(".webp") ? "private, max-age=900" : "no-store",
          "Content-Security-Policy": csp,
          "Referrer-Policy": "no-referrer",
          "Permissions-Policy": "camera=" + (url === "/camera" ? "(self)" : "()") + ", microphone=()",
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-origin",
        })
        .type(types[file.split(".").pop()!] ?? "application/octet-stream")
        .send(createReadStream(path));
    });
  }
  app.post<{ Params: { action: string }; Body: Record<string, unknown> }>(
    "/api/motion/:action",
    { bodyLimit: 65536 },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      if (
        req.headers.host !== host ||
        req.headers.origin !== "https://" + host ||
        req.headers["content-type"] !== "application/json"
      )
        return reply.code(403).send();
      prune();
      const m = req.body;
      const action = req.params.action;
      if (!m || typeof m !== "object") return reply.code(400).send();
      const list = [...rooms.values()];
      if (action === "new" && typeof m.mode === "number" && [0, 1, 2].includes(m.mode)) {
        if (rooms.size >= 50 || list.filter((x) => x.owner === req.ip).length >= 8) return reply.code(429).send();
        const key = token(),
          invite = token();
        rooms.set(key, { token: invite, until: Date.now() + 120000, mode: m.mode, owner: req.ip });
        return { key, token: invite };
      }
      if (action === "join" && typeof m.token === "string" && typeof m.pin === "string" && /^\d{6}$/.test(m.pin)) {
        const r = list.find((x) => x.token === m.token && m.mode === x.mode && !x.offer);
        const offer = description(m.sdp, "offer");
        if (r && offer) {
          r.offer = offer;
          r.pin = m.pin;
          r.client = token();
          return { client: r.client };
        }
      }
      if (action === "poll" && typeof m.client === "string") {
        const r = list.find((x) => x.client === m.client);
        if (r) return { sdp: r.answer };
      }
      const r = typeof m.key === "string" ? rooms.get(m.key) : undefined;
      if (r && action === "poll") return { sdp: r.offer, pin: r.pin };
      if (r && action === "accept" && r.offer && !r.answer) {
        const answer = description(m.sdp, "answer");
        if (answer) {
          r.answer = answer;
          return { ok: true };
        }
      }
      if (r && action === "close") {
        rooms.delete(m.key as string);
        return { ok: true };
      }
      return reply.code(400).send();
    },
  );
}
