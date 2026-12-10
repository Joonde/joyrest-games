/**
 * Календарь команды (CLAUDE.md, раздел 3, «Календарь»): каждый активный человек отмечает, когда
 * свободен и занят; владелец видит всех и закрепляет время за человеком («Мероприятие JoyRest»).
 * Проверки времени и дат — общие функции src/core/calendar.ts, права — src/data/permissions.ts.
 */
import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Sql } from "postgres";
import { addDays, cleanNote, dayIndex, dayInWindow, dayOf, isKind, PER_DAY_MAX, RANGE_MAX_DAYS, todayMoscow, validTime } from "../../src/core/calendar";
import { memberStatus, type PersonalInterval, type TeamEventInterval, type TeamInterval, type TeamStatusRow } from "../../src/core/agencyAvailability";
import { professionOf } from "../../src/core/professions";
import * as permissions from "../../src/data/permissions";
import type { AvailabilityEntry, CalendarMember } from "../../src/data/types";
import { eventSpan } from "../../src/core/events";
import { actorOf, apiGuard, sessionUser, type SessionRow } from "./auth";
import type { Bot } from "./telegram";
import { recordHostNotice } from "./notices";

export interface CalendarOptions {
  sql: Sql;
  isSite?: (request: FastifyRequest) => boolean;
  /** Часы (тесты). */
  now?: () => number;
  /** Бот уведомлений: «Снять мероприятие» отменяет его — ведущему сообщение. */
  bot?: Bot | null;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

interface Row {
  id: string;
  user_id: string;
  day: string;
  start_min: number;
  end_min: number;
  kind: string;
  note: string;
}

export function entryOf(row: Row): AvailabilityEntry {
  return {
    id: row.id,
    uid: row.user_id,
    day: row.day,
    start: row.start_min,
    end: row.end_min,
    kind: isKind(row.kind) ? row.kind : "busy",
    note: row.note,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function intervalsByMember<T extends { uid: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.uid);
    if (group) group.push(row);
    else groups.set(row.uid, [row]);
  }
  return groups;
}

/** Окно запроса: from ≤ to, не больше 62 дней; захватываем и прошлый день (вечер за полночь). */
export function rangeOf(query: unknown): { from: string; to: string } | null {
  const q = isRecord(query) ? query : {};
  const from = typeof q.from === "string" ? q.from : "";
  const to = typeof q.to === "string" ? q.to : "";
  const a = dayIndex(from);
  const b = dayIndex(to);
  if (a === null || b === null || b < a || b - a > RANGE_MAX_DAYS) return null;
  return { from: dayOf(a - 1), to };
}

export function registerCalendar(app: FastifyInstance, options: CalendarOptions): void {
  const { sql } = options;
  const now = options.now ?? Date.now;
  const isOwner = (id: string) => permissions.isAdmin({ uid: id, role: "host", active: true });

  app.register(async (api) => {
    api.addHook("onRequest", apiGuard(options.isSite));

    function fail(reply: FastifyReply, status: number, code: string) {
      return reply.code(status).send({ error: code });
    }

    async function requireUser(request: FastifyRequest, reply: FastifyReply, check: (user: SessionRow) => boolean): Promise<SessionRow | null> {
      const user = await sessionUser(sql, request, reply);
      if (!user) {
        fail(reply, 401, "unauthenticated");
        return null;
      }
      if (!check(user)) {
        fail(reply, 403, "permission-denied");
        return null;
      }
      return user;
    }

    const select = sql`select id, user_id, to_char(day, 'YYYY-MM-DD') as day, start_min, end_min, kind, note from availability`;

    /** Проверенная запись из тела запроса (без владельца и вида). */
    function parseBody(body: unknown): { id: string; day: string; start: number; end: number; note: string } | null {
      const b = isRecord(body) ? body : {};
      const id = typeof b.id === "string" && ID.test(b.id) ? b.id : null;
      const day = typeof b.day === "string" ? b.day : "";
      if (!id || !dayInWindow(day, todayMoscow(now())) || !validTime(b.start, b.end)) return null;
      return { id, day, start: b.start as number, end: b.end as number, note: cleanNote(b.note) };
    }

    async function dayFull(uid: string, day: string, id: string): Promise<boolean> {
      const [row] = await sql<{ count: number }[]>`
        select count(*)::int as count from availability where user_id = ${uid} and day = ${day} and id <> ${id}`;
      return (row?.count ?? 0) >= PER_DAY_MAX;
    }

    // Свои записи за период (и записи прошлого дня — вечер за полночь).
    api.get("/api/calendar", async (request, reply) => {
      const user = await requireUser(request, reply, (u) => permissions.canEditOwnCalendar(actorOf(u)));
      if (!user) return reply;
      const range = rangeOf(request.query);
      if (!range) return fail(reply, 400, "invalid-argument");
      const rows = await sql<Row[]>`${select}
        where user_id = ${user.id} and day between ${range.from} and ${range.to} order by day, start_min`;
      return { entries: rows.map(entryOf) };
    });

    // Вся команда за период — только владелец: люди (без почт) и их записи.
    api.get("/api/calendar/team", async (request, reply) => {
      const user = await requireUser(request, reply, (u) => permissions.canViewTeamCalendar(actorOf(u)));
      if (!user) return reply;
      const range = rangeOf(request.query);
      if (!range) return fail(reply, 400, "invalid-argument");
      const people = await sql<{ id: string; name: string; role: string; profession: string | null }[]>`
        select id, name, role, profession from users where active = true order by (role = 'admin') desc, name`;
      const rows = await sql<Row[]>`${select}
        where day between ${range.from} and ${range.to}
          and user_id in (select id from users where active = true)
        order by day, start_min`;
      const members: CalendarMember[] = people.map((p) => ({
        uid: p.id,
        name: p.name,
        profession: professionOf(p.profession),
        owner: isOwner(p.id) || p.role === "admin",
      }));
      return { members, entries: rows.map(entryOf) };
    });

    api.get("/api/calendar/team/status", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      if (!(await requireUser(request, reply, (u) => permissions.canViewTeamCalendar(actorOf(u))))) return reply;
      const current = now();
      const day = todayMoscow(current);
      const previous = addDays(day, -1);
      const tomorrow = addDays(day, 1);
      const [people, intervals, events] = await Promise.all([
        sql<{ uid: string; name: string; avatar: string | null; role: string; profession: string | null }[]>`
          select id as uid, name, avatar_sha as avatar, role, profession from users where active order by name`,
        sql<(PersonalInterval & { uid: string })[]>`
          select user_id as uid, to_char(day, 'YYYY-MM-DD') as day, start_min as start, end_min as end, kind
          from availability where day between ${previous} and ${tomorrow}
            and kind in ('free', 'busy', 'booked')`,
        sql<(TeamInterval & { uid: string; accepted: boolean; completed: boolean })[]>`
          select host_id as uid, to_char(day, 'YYYY-MM-DD') as day, start_min as start, end_min as end,
            (accepted_at is not null) as accepted, (held is true) as completed
          from events where day between ${previous} and ${day}
            and cancelled_at is null and declined_at is null and held is distinct from false
          order by day, start_min`,
      ]);
      const personal = intervalsByMember(intervals);
      const assigned = intervalsByMember(events);
      const members: TeamStatusRow[] = people.map((p) => {
        const accepted: TeamEventInterval[] = [];
        const pending: TeamInterval[] = [];
        for (const { day, start, end, accepted: confirmed, completed } of assigned.get(p.uid) ?? []) {
          if (confirmed) accepted.push({ day, start, end, ...(completed ? { completed: true } : {}) });
          else if (!completed) pending.push({ day, start, end });
        }
        return {
          uid: p.uid, name: p.name, avatar: p.avatar, profession: professionOf(p.profession), owner: isOwner(p.uid) || p.role === "admin",
          ...memberStatus(personal.get(p.uid) ?? [], accepted, current, pending),
        };
      });
      return { members };
    });

    // Своя отметка «свободен» или «занят». id создаёт браузер: повтор — та же запись (правка).
    api.post<{ Body: unknown }>("/api/calendar", { bodyLimit: 2048 }, async (request, reply) => {
      const user = await requireUser(request, reply, (u) => permissions.canEditOwnCalendar(actorOf(u)));
      if (!user) return reply;
      const input = parseBody(request.body);
      const kind = isRecord(request.body) ? request.body.kind : null;
      if (!input || (kind !== "free" && kind !== "busy")) return fail(reply, 400, "invalid-argument");
      const [existing] = await sql<{ user_id: string; kind: string }[]>`select user_id, kind from availability where id = ${input.id}`;
      if (existing && (existing.user_id !== user.id || existing.kind === "booked")) return fail(reply, 403, "permission-denied");
      if (await dayFull(user.id, input.day, input.id)) return fail(reply, 429, "resource-exhausted");
      const [row] = await sql<Row[]>`
        insert into availability (id, user_id, day, start_min, end_min, kind, note, created_by)
        values (${input.id}, ${user.id}, ${input.day}, ${input.start}, ${input.end}, ${kind}, ${input.note}, ${user.id})
        on conflict (id) do update set day = excluded.day, start_min = excluded.start_min, end_min = excluded.end_min,
          kind = excluded.kind, note = excluded.note, updated_at = now()
          where availability.user_id = excluded.user_id and availability.kind <> 'booked'
        returning id, user_id, to_char(day, 'YYYY-MM-DD') as day, start_min, end_min, kind, note`;
      // Строки нет — запись с этим id успела стать чужой или закреплённой (одновременный запрос).
      if (!row) return fail(reply, 403, "permission-denied");
      request.log.info({ calendar: "save" }, "calendar");
      return entryOf(row);
    });

    // Владелец закрепляет время за человеком: у того это время становится занятым.
    api.post<{ Body: unknown }>("/api/calendar/book", { bodyLimit: 2048 }, async (request, reply) => {
      const user = await requireUser(request, reply, (u) => permissions.canViewTeamCalendar(actorOf(u)));
      if (!user) return reply;
      const input = parseBody(request.body);
      const uid = isRecord(request.body) && typeof request.body.uid === "string" ? request.body.uid : "";
      if (!input || !ID.test(uid)) return fail(reply, 400, "invalid-argument");
      const [person] = await sql<{ active: boolean }[]>`select active from users where id = ${uid}`;
      if (!person?.active) return fail(reply, 404, "not-found");
      const [existing] = await sql<{ user_id: string; kind: string }[]>`select user_id, kind from availability where id = ${input.id}`;
      if (existing && (existing.user_id !== uid || existing.kind !== "booked")) return fail(reply, 409, "already-exists");
      if (await dayFull(uid, input.day, input.id)) return fail(reply, 429, "resource-exhausted");
      const [row] = await sql<Row[]>`
        insert into availability (id, user_id, day, start_min, end_min, kind, note, created_by)
        values (${input.id}, ${uid}, ${input.day}, ${input.start}, ${input.end}, 'booked', ${input.note}, ${user.id})
        on conflict (id) do update set day = excluded.day, start_min = excluded.start_min, end_min = excluded.end_min,
          note = excluded.note, updated_at = now()
          where availability.kind = 'booked' and availability.user_id = excluded.user_id
        returning id, user_id, to_char(day, 'YYYY-MM-DD') as day, start_min, end_min, kind, note`;
      if (!row) return fail(reply, 409, "already-exists");
      request.log.info({ calendar: "book" }, "calendar");
      return entryOf(row);
    });

    api.delete<{ Params: { id: string } }>("/api/calendar/:id", { bodyLimit: 1024 }, async (request, reply) => {
      const user = await requireUser(request, reply, (u) => permissions.canEditOwnCalendar(actorOf(u)));
      if (!user) return reply;
      const id = request.params.id;
      if (!ID.test(id)) return fail(reply, 404, "not-found");
      const [existing] = await sql<{ user_id: string; kind: string }[]>`select user_id, kind from availability where id = ${id}`;
      // Уже нет — повтор после обрыва связи: успех.
      if (!existing) return { ok: true };
      if (!permissions.canRemoveCalendarEntry(actorOf(user), { uid: existing.user_id, kind: existing.kind })) {
        return fail(reply, 403, "permission-denied");
      }
      // Мероприятие было не отменено — после снятия его ведущему в колокольчик «Отменено» (6 ноября 2026).
      const [wasLive] = id.startsWith("ev-")
        ? await sql<{ live: boolean; owner: string | null; owner_name: string | null }[]>`
            select (e.cancelled_at is null) as live, u.id as owner, u.name as owner_name
            from events e left join users u on u.id = e.created_by and u.active where e.id = ${id.slice(3)}`
        : [];
      // «Кто взял — тот и ведёт» (12 ноября 2026): снять чужое мероприятие нельзя — так же, как «Отменить мероприятие».
      if (wasLive?.owner && wasLive.owner !== user.id) return reply.code(409).send({ error: "failed-precondition", reason: "owned", by: wasLive.owner_name ?? "" });
      await sql.begin(async (tx) => {
        await tx`delete from availability where id = ${id}`;
        // Запись мероприятия планировщика: снять время — значит отменить мероприятие (оно уходит в «Отменённые»).
        if (id.startsWith("ev-")) await tx`update events set cancelled_at = coalesce(cancelled_at, now()), updated_at = now() where id = ${id.slice(3)}`;
      });
      if (id.startsWith("ev-") && wasLive?.live) {
        const [e] = await sql<{ host_id: string; title: string; day: string; start_min: number; end_min: number }[]>`
          select host_id, title, to_char(day, 'YYYY-MM-DD') as day, start_min, end_min from events where id = ${id.slice(3)}`;
        if (e) {
          await recordHostNotice(sql, { kind: "cancelled", userId: e.host_id, event: { id: id.slice(3), title: e.title, day: e.day, start: e.start_min, end: e.end_min }, by: { id: user.id, name: user.name } }).catch(() =>
            request.log.warn({ calendar: "bell" }, "calendar: уведомление в колокольчик не записалось"),
          );
        }
      }
      // В Telegram — тем же путём, что «Отменить мероприятие» (`eventNotice`): он ещё и убирает кнопку «Принял, готовлюсь»
      // под прошлым сообщением (диагностика 12 ноября 2026: после «Снять мероприятие» кнопка оставалась рабочей).
      if (id.startsWith("ev-") && options.bot && wasLive?.live) {
        const [e] = await sql<{ host_id: string; title: string; guests: number | null; day: string; start_min: number; end_min: number }[]>`
          select host_id, title, guests, to_char(day, 'YYYY-MM-DD') as day, start_min, end_min from events where id = ${id.slice(3)}`;
        if (e) {
          const ev = { id: id.slice(3), title: e.title, guests: e.guests, day: e.day, start: e.start_min, end: e.end_min };
          const span = eventSpan(ev);
          if (span) void options.bot.eventNotice("cancelled", e.host_id, ev, new Date(span.from)).catch(() => undefined);
        }
      }
      if (id.startsWith("ev-") && wasLive?.live) await sql`insert into event_log (id, event_id, by_name, text) values (${`l${randomBytes(12).toString("base64url")}`}, ${id.slice(3)}, ${user.name.slice(0, 80)}, ${"Снял(а) мероприятие в «Кто может» — отменено"})`.catch(() => undefined);
      request.log.info({ calendar: "remove" }, "calendar");
      return { ok: true };
    });
  });
}
