import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Sql } from "postgres";
import {
  ACTIVITY_ASSET, ACTIVITY_CATEGORIES, ACTIVITY_DAYS, ACTIVITY_ERROR_NAMES, ACTIVITY_FAULTS, ACTIVITY_ID,
  ACTIVITY_SESSION_CODE, ACTIVITY_SURFACES, type ActivityAction, type ActivityCategory, type ActivityEntry, type ActivityPage, type ActivitySurface,
} from "../../src/core/activity";
import * as permissions from "../../src/data/permissions";
import { actorOf, apiGuard, authenticatedAccount, sessionUser } from "./auth";
import { WindowLimiter } from "./lead";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const PAGE = 50;
type Route = readonly [ActivityCategory, ActivityAction, ActivitySurface?];
const ROUTES: Readonly<Record<string, Route>> = {
  "POST /api/auth/login": ["accounts", "login"],
  "POST /api/auth/logout": ["accounts", "logout"],
  "POST /api/auth/password": ["accounts", "password"],
  "POST /api/users": ["accounts", "accountCreate"],
  "POST /api/users/:id/access": ["accounts", "accountAccess"],
  "POST /api/users/:id/active": ["accounts", "accountActive"],
  "POST /api/users/:id/profession": ["accounts", "accountProfession"],
  "POST /api/users/:id/password": ["accounts", "accountReset"],
  "POST /api/clients": ["clients", "clientSave"],
  "POST /api/clients/:id/status": ["clients", "clientStatus"],
  "POST /api/clients/:id/take": ["clients", "clientTake"],
  "POST /api/clients/:id/archive": ["clients", "clientArchive"],
  "POST /api/clients/:id/restore": ["clients", "clientRestore"],
  "POST /api/events": ["events", "eventSave"],
  "POST /api/events/:id/accept": ["events", "eventAccept"],
  "POST /api/events/:id/decline": ["events", "eventDecline"],
  "POST /api/events/:id/cancel": ["events", "eventCancel"],
  "POST /api/events/:id/restore": ["events", "eventRestore"],
  "POST /api/events/:id/take": ["events", "eventTake"],
  "POST /api/events/:id/held": ["events", "eventHeld"],
  "POST /api/events/:id/refund": ["events", "eventRefund"],
  "POST /api/events/:id/refund-done": ["events", "eventRefundDone"],
  "POST /api/events/:id/rest": ["events", "eventRest"],
  "POST /api/events/:id/overtime": ["events", "eventOvertime"],
  "DELETE /api/events/:id": ["events", "eventDelete"],
  "POST /api/notices/hidden": ["notices", "noticeHide"],
  "POST /api/games": ["games", "gameCreate"],
  "PATCH /api/games/:id": ["games", "gameEdit"],
  "DELETE /api/games/:id": ["games", "gameDelete"],
  "POST /api/sessions": ["games", "sessionCreate", "host"],
  "POST /api/sessions/:id/phase": ["games", "sessionPhase", "host"],
  "POST /api/sessions/:id/finish": ["games", "sessionFinish", "host"],
  "POST /api/rooms/:id/command": ["games", "roomCommand", "host"],
};

const prepayments = new WeakSet<FastifyRequest>();
export function markActivityPrepayment(request: FastifyRequest) {
  prepayments.add(request);
}

function record(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function boundedText(value: unknown, format: RegExp): string | null {
  return typeof value === "string" && format.test(value) ? value : null;
}

function option<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return allowed.find((item) => item === value) ?? null;
}

function browserOf(agent = ""): string {
  const family = [
    [/Edg(?:A|iOS)?\//, "Edge"], [/Firefox\/|FxiOS\//, "Firefox"], [/YaBrowser\//, "Яндекс Браузер"],
    [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"],
  ] as const;
  const browser = family.find(([test]) => test.test(agent))?.[1] ?? "Другой браузер";
  if (/iPhone|iPad|iPod/.test(agent)) return `${browser} · iOS`;
  if (/Android/.test(agent)) return `${browser} · Android`;
  return browser;
}

function responseOf(payload: unknown): Record<string, unknown> {
  // Парсим только короткие метаданные создания. Тексты ошибок и тела запросов в журнал не передаются.
  if (typeof payload !== "string") return {};
  try {
    return record(JSON.parse(payload));
  } catch {
    return {};
  }
}

type WriteEntry = Omit<ActivityEntry, "id" | "at" | "actorName" | "version">;

export async function cleanupActivity(sql: Sql, now = Date.now()): Promise<number> {
  const rows = await sql`delete from studio_activity where at < ${new Date(now - ACTIVITY_DAYS * DAY)}`;
  return rows.count;
}

export function registerActivity(app: FastifyInstance, sql: Sql, version: string, isSite?: (request: FastifyRequest) => boolean): void {
  const faultsPerIp = new WindowLimiter(20, HOUR);
  const faultsTotal = new WindowLimiter(300, HOUR);
  const gameErrors = new WindowLimiter(600, HOUR);

  function write(entry: WriteEntry) {
    return sql`insert into studio_activity (category, action, actor_id, subject_id, session_code, request_id, status, surface, detail, location, browser, version)
      values (${entry.category}, ${entry.action}, ${entry.actorId}, ${entry.subjectId}, ${entry.sessionCode}, ${entry.requestId},
              ${entry.status}, ${entry.surface}, ${entry.detail}, ${entry.location}, ${entry.browser}, ${version})`;
  }

  app.addHook("onSend", async (request, reply, payload) => {
    const url = request.routeOptions.url ?? "";
    const mapped = ROUTES[`${request.method} ${url}`];
    const status = reply.statusCode;
    const actorId = authenticatedAccount(request);
    const inGame = /^\/api\/(sessions|rooms)(\/|$)/.test(url);
    const hostControl = url === "/api/sessions/:id/apply" || url === "/api/rooms/:id/command";
    const gameError = inGame && (status >= 500 || (hostControl && status === 409 && actorId !== null));
    if ((!mapped || !actorId) && !gameError) return payload;
    if (gameError && !gameErrors.take("app", Date.now())) return payload;

    const [category, baseAction, surface] = gameError
      ? ["faults", "gameRequest", hostControl ? "host" : undefined] as const
      : mapped;
    const params = record(request.params);
    const body = record(request.body);
    const action = baseAction === "noticeHide" && body.hidden === false ? "noticeRestore"
      : baseAction === "eventSave" && prepayments.has(request) ? "eventPrepaid" : baseAction;
    const response = status < 300 && (action === "clientSave" || action === "accountCreate" || action === "sessionCreate") ? responseOf(payload) : {};
    const subjectId = boundedText(params.id ?? response.id ?? record(response.account).uid ?? body.id, ACTIVITY_ID);
    const sessionCode = inGame ? boundedText(params.code ?? response.code, ACTIVITY_SESSION_CODE) : null;
    const detail = gameError ? url : action === "roomCommand" && status < 300 ? boundedText(body.cmd, /^[a-zA-Z0-9._-]{1,48}$/) : null;
    reply.header("X-JoyRest-Request-ID", request.id);
    try {
      await write({ category, action, actorId, subjectId, sessionCode, requestId: request.id, status,
        surface: surface ?? null, detail, location: null, browser: inGame ? browserOf(request.headers["user-agent"]) : null });
    } catch {
      request.log.warn({ activity: "write-failed" }, "activity");
    }
    return payload;
  });

  app.register(async (api) => {
    api.addHook("onRequest", apiGuard(isSite));

    api.get("/api/activity", async (request, reply): Promise<ActivityPage | typeof reply> => {
      const owner = await sessionUser(sql, request, reply);
      if (!owner) return reply.code(401).send({ error: "unauthenticated" });
      if (!permissions.canManageHosts(actorOf(owner))) return reply.code(403).send({ error: "permission-denied" });
      const query = record(request.query);
      const category = option(query.category, Object.keys(ACTIVITY_CATEGORIES));
      const actor = boundedText(query.actor, ACTIVITY_ID);
      const q = boundedText(query.q, ACTIVITY_ID);
      const before = boundedText(query.before, /^\d{1,19}$/);
      const days = query.days === "1" ? 1 : query.days === "7" ? 7 : ACTIVITY_DAYS;
      if ((query.category && !category) || (query.actor && !actor) || (query.q && !q)
        || (query.before && (!before || BigInt(before) > 9_223_372_036_854_775_807n))) {
        return reply.code(400).send({ error: "invalid-argument" });
      }
      const now = Date.now();
      const cutoff = new Date(now - days * DAY);
      const [rows, people] = await Promise.all([
        sql<Array<Omit<ActivityEntry, "at"> & { at: Date }>>`
          select j.id::text, j.at, j.category, j.action, j.actor_id as "actorId", u.name as "actorName", j.subject_id as "subjectId",
            coalesce(j.session_code, s.code) as "sessionCode", j.request_id as "requestId", j.status,
            j.surface, j.detail, j.location, j.browser, j.version
          from studio_activity j left join users u on u.id = j.actor_id
          left join sessions s on s.id = j.subject_id and (j.surface is not null or j.action = 'gameRequest') and j.session_code is null
          where j.at >= ${cutoff}
            ${before ? sql`and j.id < ${before}::bigint` : sql``}
            ${category ? sql`and j.category = ${category}` : sql``}
            ${actor ? sql`and j.actor_id = ${actor}` : sql``}
            ${q ? sql`and (j.subject_id = ${q} or coalesce(j.session_code, s.code) = ${q} or j.request_id = ${q})` : sql``}
          order by j.id desc limit ${PAGE + 1}`,
        sql<{ id: string; name: string }[]>`select u.id, u.name from users u
          where exists (select 1 from studio_activity j where j.actor_id = u.id and j.at >= ${new Date(now - ACTIVITY_DAYS * DAY)})
          order by u.name, u.id`,
      ]);
      const entries = rows.slice(0, PAGE).map((row) => ({ ...row, at: row.at.getTime() }));
      return { entries, people, next: rows.length > PAGE ? entries.at(-1)?.id ?? null : null };
    });

    api.post("/api/activity/fault", { bodyLimit: 1024 }, async (request, reply) => {
      const body = record(request.body);
      const sessionCode = boundedText(body.code, ACTIVITY_SESSION_CODE);
      const action = option(body.kind, ACTIVITY_FAULTS);
      const surface = option(body.surface, Object.keys(ACTIVITY_SURFACES) as ActivitySurface[]);
      if (!sessionCode || !action || !surface) return reply.code(400).send({ error: "invalid-argument" });
      const now = Date.now();
      if (!faultsPerIp.take(request.ip, now) || !faultsTotal.take("app", now)) return reply.code(429).send({ error: "resource-exhausted" });
      const [session] = await sql<{ id: string }[]>`select id from sessions where code = ${sessionCode} order by created_at desc limit 1`;
      if (!session) return reply.code(204).send();
      const user = await sessionUser(sql, request, reply);
      const asset = boundedText(body.asset, ACTIVITY_ASSET);
      const line = typeof body.line === "number" && Number.isInteger(body.line) && body.line > 0 && body.line <= 10_000_000 ? body.line : null;
      const column = typeof body.column === "number" && Number.isInteger(body.column) && body.column > 0 && body.column <= 10_000_000 ? body.column : null;
      const location = asset && line ? `${asset}:${line}${column ? `:${column}` : ""}` : asset;
      await write({ category: "faults", action, actorId: user?.id ?? null, subjectId: session.id, sessionCode,
        requestId: request.id, status: null, surface, detail: option(body.error, ACTIVITY_ERROR_NAMES), location, browser: browserOf(request.headers["user-agent"]) });
      return reply.code(204).send();
    });
  });
}
