// Short-lived practice games for the test domain. No production sessions or persisted guest data.
import { randomBytes, randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Frame, Mode, Phase, Game, Hero, Role } from "../../test-motion/duo/types";

const domain = "test.games.joy-rest.ru";
const token = () => randomBytes(20).toString("base64url");
const wallNames = [
  "Буква Т",
  "Победа",
  "Ворота",
  "Низкая буква V",
  "Маяк справа",
  "Маяк слева",
  "Вверх",
  "Низкие ворота",
  "Угол справа",
  "Угол слева",
  "Стрелка вправо",
  "Стрелка влево",
  "Диагональ вправо",
  "Диагональ влево",
  "Широкая звезда",
  "Семафор вправо",
  "Семафор влево",
  "Вилка вправо",
  "Вилка влево",
  "Низкая звезда",
];
const mime = [
  ["fd99a8", "Профессия", "Пекарь", "Булочник", "Пекарня", "Печёт хлеб", "Пекарша", "Месить тесто"],
  ["38c17d", "Профессия", "Дирижёр", "Руководитель оркестра", "Дирижировать", "Дирижёр оркестра"],
  ["b97c51", "Профессия", "Фотограф", "Фотокорреспондент", "Фотографировать", "Фотографирует", "Фотографка"],
  ["58f092", "Профессия", "Водитель", "Шофёр", "Автомобилист", "Водитель автомобиля", "Водитель машины", "Таксист"],
  ["7f5121", "Профессия", "Гитарист", "Гитаристка", "Игра на гитаре", "Играть на гитаре", "Гитара", "Играет на гитаре"],
  ["43b5ef", "Действие", "Чистить зубы", "Чистка зубов", "Чистит зубы", "Чищу зубы", "Чистим зубы", "Почистить зубы"],
  [
    "235cc1",
    "Действие",
    "Раскрыть зонт",
    "Открыть зонтик",
    "Раскрывает зонт",
    "Открыть зонт",
    "Зонт",
    "Зонтик",
    "Раскрыть зонтик",
    "Открывает зонтик",
  ],
  [
    "852b8a",
    "Действие",
    "Плыть брассом",
    "Плавание брассом",
    "Плавать",
    "Плавание",
    "Брасс",
    "Плывёт",
    "Плавать брассом",
    "Плыть",
  ],
  ["c12e56", "Эмоция", "Радость", "Восторг", "Счастье", "Веселье", "Радуется", "Ликование"],
  ["ad6db1", "Эмоция", "Удивление", "Изумление", "Удивлена", "Удивляется", "Шок", "Удивлён", "Удивиться"],
].map(([key, kind, name, ...aliases]) => ({ key: key!, kind: kind!, name: name!, aliases }));
export const partyArt = ["poses", ...mime.map((x) => x.key)];
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^а-яa-z0-9]+/g, " ")
    .trim();
const shuffle = <T>(values: T[]) => {
  const out = values.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};
type Player = {
  id: string;
  key: string;
  name: string;
  points: number;
  text?: string;
  mark?: number;
  ok?: boolean;
  missed?: boolean;
};
type Room = {
  code: string;
  owner: string;
  created: number;
  seq: number;
  expires: number;
  host: string;
  screen: string;
  game: Game;
  hero: Hero;
  mode: Mode;
  phase: Phase;
  players: Player[];
  index: number;
  total: number;
  price: number;
  deck: number[];
  options: number[];
  ticket: string;
  from: number;
  until: number;
  seconds: number;
};
const add = (r: Room, name: string) => {
  const p = { id: token().slice(0, 10), key: token(), name, points: 0 };
  r.players.push(p);
  return p;
};
const sent = (p: Player) => p.text !== undefined || p.mark !== undefined;
const item = (r: Room) => r.deck[r.index]!;
const duration = (r: Room) => (r.game === "mime" ? r.seconds : item(r) < 8 ? 5 : item(r) < 15 ? 4 : 3);
function begin(r: Room, now: number) {
  const n = item(r);
  for (const p of r.players) {
    delete p.text;
    delete p.ok;
    delete p.mark;
    delete p.missed;
  }
  if (r.game === "wall") {
    // Avoid two nearly identical star poses as distractors for the small display.
    const pool = wallNames
      .map((_, i) => i)
      .filter((i) => i !== n && (![1, 14, 19].includes(n) || ![1, 14, 19].includes(i)));
    r.options = shuffle([n, ...shuffle(pool).slice(0, 2)]);
  }
  r.ticket = token();
  r.phase = "play";
  r.from = now + (r.mode === "solo" ? 1800 : 3400);
  r.until = r.from + duration(r) * 1000;
}
function publish(r: Room) {
  if (r.phase !== "review") return;
  for (const p of r.players) if (p.ok) p.points += r.price;
  r.phase = "result";
}
function finish(r: Room) {
  if (r.phase !== "play") return;
  for (const p of r.players) {
    if (r.game === "wall") {
      p.missed = p.mark === -1 || p.mark === undefined;
      p.ok = p.mark === item(r);
    } else {
      const x = mime[item(r)]!;
      p.ok = [x.name, ...x.aliases].map(normalize).includes(normalize(p.text ?? ""));
    }
  }
  r.phase = "review";
  if (r.mode === "solo") publish(r);
}
function update(r: Room, now: number) {
  if (r.phase === "play" && now >= r.until + (r.game === "wall" ? 1800 : 0)) {
    finish(r);
    r.seq++;
  }
}
function frame(r: Room, now: number, role: Role, p?: Player): Frame {
  const publicResult = r.phase === "result" || r.phase === "end",
    admin = role === "host",
    seen = publicResult || admin;
  const x = r.game === "mime" ? mime[item(r)]! : undefined;
  const data: Frame = {
    now,
    created: r.created,
    seq: r.seq,
    code: r.code,
    game: r.game,
    hero: r.hero,
    mode: r.mode,
    phase: r.phase,
    role,
    mine: p?.id,
    screen: admin ? r.screen : undefined,
    index: r.index,
    total: r.total,
    price: r.price,
    ticket: r.ticket,
    from: r.from,
    until: r.until,
    entries: r.players.map((a) => ({
      id: a.id,
      name: a.name,
      points: a.points,
      sent: sent(a),
      ...(a === p || admin ? { text: a.text, mark: a.mark } : {}),
      ...(seen ? { ok: a.ok, missed: a.missed } : {}),
    })),
  };
  if (r.phase === "lobby" || r.phase === "end") return data;
  if (x) {
    data.art = x.key;
    data.kind = x.kind;
    if (seen) {
      data.answer = x.name;
      data.aliases = x.aliases;
    }
    if (admin) data.replaceable = r.deck.slice(r.total).some((i) => mime[i]?.kind === x.kind);
  } else {
    data.art = "poses";
    data.target = item(r);
    data.options = r.options;
    if (seen) data.answer = wallNames[item(r)];
  }
  return data;
}
const isName = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0 && s.length <= 24 && !/[\x00-\x1f\x7f]/u.test(s);
export function registerMotionParty(app: FastifyInstance, clock = Date.now) {
  const rooms = new Map<string, Room>();
  const prune = () => {
    for (const r of rooms.values()) if (r.expires < clock()) rooms.delete(r.code);
  };
  const timer = setInterval(prune, 60000).unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    rooms.clear();
  });
  app.post<{ Body: Record<string, unknown> }>("/api/duo", { bodyLimit: 2048 }, async (req, res) => {
    res.header("Cache-Control", "no-store");
    const fail = (status: number, reason: string) => res.code(status).send({ reason });
    const bad = () => fail(409, "Действие уже завершено. Обновите игру.");
    if (
      req.headers.host !== domain ||
      req.headers.origin !== "https://" + domain ||
      !req.headers["content-type"]?.startsWith("application/json")
    )
      return fail(404, "Игра доступна на тестовой площадке.");
    const b = req.body;
    if (!b || typeof b !== "object") return bad();
    const { action, key, game, hero, mode } = b,
      now = clock();
    if (action === "create") {
      prune();
      if (
        (game !== "wall" && game !== "mime") ||
        (hero !== "joy" && hero !== "iskra") ||
        (mode !== "group" && mode !== "solo" && !(mode === "oral" && game === "mime"))
      )
        return bad();
      if (rooms.size >= 200 || [...rooms.values()].filter((r) => r.owner === req.ip).length >= 32)
        return fail(429, "Слишком много открытых игр. Завершите предыдущую.");
      let code;
      do {
        code = String(randomInt(100000, 1000000));
      } while (rooms.has(code));
      const all =
        game === "wall"
          ? wallNames.map((_, i) => i)
          : mime.map((_, i) => i).filter((i) => !b.topic || b.topic === "Все" || mime[i]!.kind === b.topic);
      if (!all.length) return bad();
      const deck =
        game === "wall"
          ? [0, ...shuffle(all.slice(1, 8)), ...shuffle(all.slice(8, 15)), ...shuffle(all.slice(15))]
          : shuffle(all);
      const total = Math.min(deck.length, [3, 5, 10, 20].includes(Number(b.total)) ? Number(b.total) : 5);
      const r: Room = {
        code,
        owner: req.ip,
        created: now,
        seq: 0,
        expires: now + 3600000,
        host: token(),
        screen: token(),
        game,
        hero,
        mode,
        phase: "lobby",
        players: [],
        index: 0,
        total,
        deck,
        options: [],
        price: [50, 100, 150, 200].includes(Number(b.price)) ? Number(b.price) : 100,
        seconds: [15, 20, 30].includes(Number(b.seconds)) ? Number(b.seconds) : 15,
        from: 0,
        until: 0,
        ticket: token(),
      };
      rooms.set(code, r);
      if (mode === "solo") {
        const p = add(r, "Вы");
        begin(r, now);
        return { ...frame(r, now, "solo", p), key: p.key };
      }
      return { ...frame(r, now, "host"), key: r.host };
    }
    const r = typeof b.code === "string" ? rooms.get(b.code) : undefined;
    if (!r || r.expires <= now) return fail(404, "Комната закрыта. Начните новую игру.");
    update(r, now);
    if (action === "join" || action === "team") {
      if (r.phase !== "lobby" || (action === "join" ? r.mode !== "group" : r.mode !== "oral" || key !== r.host))
        return fail(409, "Вход в эту игру уже закрыт.");
      if (!isName(b.name)) return fail(400, "Введите название до 24 символов.");
      const name = b.name.trim();
      if (r.players.length >= 50) return fail(409, "Все места заняты.");
      if (r.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) return fail(409, "Это имя уже занято.");
      const person = add(r, name);
      r.seq++;
      if (action === "join") return { ...frame(r, now, "guest", person), key: person.key };
      return frame(r, now, "host");
    }
    const p = r.players.find((a) => a.key === key);
    const role: Role | undefined = p
      ? r.mode === "solo"
        ? "solo"
        : "guest"
      : key === r.host
        ? "host"
        : key === r.screen
          ? "screen"
          : undefined;
    if (!role) return fail(403, "Откройте ссылку из своей комнаты.");
    const control = role === "solo" || role === "host";
    if (control) r.expires = now + 3600000;
    const read = () => frame(r, now, role, p);
    if (action === "poll") return read();
    if (action === "close" && control) {
      rooms.delete(r.code);
      return { closed: true };
    }
    if (b.ticket !== r.ticket) return bad();
    if (action === "reply" && p && r.mode !== "oral" && r.phase === "play" && !sent(p)) {
      if (r.game === "mime") {
        if (now < r.from || now >= r.until || typeof b.text !== "string" || !b.text.trim() || b.text.length > 72)
          return bad();
        p.text = b.text.trim();
      } else {
        if (
          now < r.until - 140 ||
          now >= r.until + 1800 ||
          typeof b.mark !== "number" ||
          ![-2, -1, ...r.options].includes(b.mark)
        )
          return bad();
        p.mark = b.mark;
      }
      if (r.mode === "solo" || (r.game === "wall" && r.players.every(sent))) finish(r);
    } else if (control && action === "start" && r.phase === "lobby" && r.players.length) {
      begin(r, now);
    } else if (control && action === "next" && r.phase === "result") {
      if (r.index + 1 >= r.total) {
        r.phase = "end";
        r.ticket = token();
      } else {
        r.index++;
        begin(r, now);
      }
    } else if (
      control &&
      action === "pass" &&
      r.phase === "play" &&
      r.game === "mime" &&
      now >= r.from &&
      (role === "solo" || r.mode === "oral" || r.players.every(sent))
    ) {
      finish(r);
    } else if (role === "host" && action === "judge" && r.phase === "review" && r.game === "mime") {
      const entry = r.players.find((x) => x.id === b.id);
      if (!entry || typeof b.ok !== "boolean" || (!sent(entry) && r.mode !== "oral")) return bad();
      entry.ok = b.ok;
    } else if (role === "host" && action === "publish" && r.phase === "review") {
      publish(r);
    } else if (
      control &&
      action === "repeat" &&
      (r.phase === "review" || r.phase === "result" || (role === "host" && r.phase === "play"))
    ) {
      if (r.phase === "result") for (const a of r.players) if (a.ok) a.points -= r.price;
      begin(r, now);
    } else if (
      role === "host" &&
      action === "replace" &&
      r.game === "mime" &&
      (r.phase === "play" || r.phase === "review")
    ) {
      const k = r.deck.findIndex((a, i) => i >= r.total && mime[a]!.kind === mime[item(r)]!.kind);
      if (k < 0) return bad();
      r.deck[r.index] = r.deck[k]!;
      r.deck.splice(k, 1);
      begin(r, now);
    } else return bad();
    r.seq++;
    return read();
  });
}
