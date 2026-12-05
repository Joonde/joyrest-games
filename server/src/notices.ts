/**
 * Колокольчик уведомлений студии (CLAUDE.md, раздел 3, «Уведомления в студии»; решение владельца 17 октября 2026).
 * Владельцу и менеджеру по продажам (`permissions.canManageClients`): новые обращения клиентов — заявка и вопрос с сайта,
 * запрос по QR, расчёт или пересланное сообщение из Telegram — и клиенты, которые ждут ответа в Telegram больше 30 минут.
 * Обращения собираются из `client_contacts` и `tg_chats`. Для каждого сотрудника сохраняем время открытия колокольчика
 * (`notice_seen`) и скрытые строки (`notice_hidden`). В журнал — только действие.
 * Колокольчик ведущего (решение владельца 6 ноября 2026): каждому активному человеку команды — его мероприятия
 * (назначено, изменено, снято, отменено) из `host_notices`; без имени, телефона и адреса клиента. Там же (12 ноября 2026):
 * владельцу — «предоплата отмечена» и «верните предоплату», менеджеру, запросившему возврат, — «предоплата возвращена».
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Sql } from "postgres";
import { randomBytes } from "node:crypto";
import { dayTitle, rangeLabel } from "../../src/core/calendar";
import { SOURCE_TITLES, type ClientSource } from "../../src/core/clients";
import * as permissions from "../../src/data/permissions";
import type { Notice, NoticesState } from "../../src/data/types";
import { actorOf, apiGuard, sessionUser } from "./auth";

/** Какие обращения — уведомления: пришли от клиента сами, а не записаны командой. */
export const NOTICE_SOURCES: ClientSource[] = ["site", "question", "venue", "telegram"];
/** Сколько последних уведомлений показывать. */
export const NOTICE_LIMIT = 30;
/** Уведомления старше — не показываем (клиент уже в «Клиентах»). */
const NOTICE_DAYS = 30;
/** Колокольчик ещё ни разу не открывали — новыми считаем обращения за последние сутки. */
const FIRST_UNREAD_HOURS = 24;
const WAIT_MINUTES = 30;

/** Что случилось с мероприятием человека — вид записи колокольчика ведущего. */
export type HostNoticeKind =
  | "created"
  | "changed"
  | "removed"
  | "cancelled"
  | "prepaid"
  | "refund"
  | "refunded"
  | "accepted"
  | "unaccepted"
  | "declined"
  | "held"
  | "debt"
  | "call"
  | "noplace"
  | "taken";
export const HOST_NOTICE_TITLES: Record<HostNoticeKind, string> = {
  created: "📅 Вам назначено мероприятие",
  changed: "✏️ Мероприятие изменено",
  removed: "↩️ Мероприятие снято с вас",
  cancelled: "✖️ Мероприятие отменено",
  // Предоплата (решение владельца 12 ноября 2026): владельцу — отметка менеджера и просьба вернуть, менеджеру — «вернули».
  prepaid: "💰 Предоплата 2 000 ₽ отмечена — проверьте, что деньги пришли",
  refund: "💸 Верните предоплату 2 000 ₽ — клиент отказался",
  refunded: "✅ Предоплата возвращена клиенту",
  // Путь клиента (12 ноября 2026): тому, кто ведёт заявку, — что сделал ведущий; за 3 дня — созвон и адрес.
  accepted: "✅ Ведущий принял мероприятие",
  unaccepted: "⏳ Ведущий ещё не подтвердил мероприятие",
  declined: "🚨 Ведущий не сможет провести — нужна замена",
  held: "🎉 Проведено — попросите у клиента отзыв",
  debt: "💰 Остаток на месте получен не полностью",
  call: "📞 Через 3 дня мероприятие — созвонитесь с клиентом",
  noplace: "📍 Нет адреса — уточните у клиента",
  taken: "↪️ Мероприятие забрали себе",
};
function isHostNoticeKind(value: string): value is HostNoticeKind {
  return Object.prototype.hasOwnProperty.call(HOST_NOTICE_TITLES, value);
}

/**
 * Записать уведомление тому, кого касается мероприятие. Что и когда — на момент записи (потом мероприятие могут
 * изменить, а строка «снято с вас» должна говорить о прежнем). Назначил сам себя — записи нет.
 */
export async function recordHostNotice(
  sql: Sql,
  input: { kind: HostNoticeKind; userId: string; event: { id: string; title: string; day: string; start: number; end: number }; by: { id: string; name: string } },
): Promise<void> {
  const { kind, userId, event, by } = input;
  if (!userId || userId === by.id) return;
  await sql`insert into host_notices (id, user_id, event_id, kind, title, day, start_min, end_min, by_name)
    values (${randomBytes(12).toString("base64url")}, ${userId}, ${event.id}, ${kind}, ${event.title.slice(0, 200)}, ${event.day},
      ${event.start}, ${event.end}, ${by.name.slice(0, 120)})`;
}

/** Уведомления ведущих старше 90 дней не нужны (показываем 30) — ночная уборка их удаляет. */
export const HOST_NOTICE_KEEP_DAYS = 90;
export async function cleanupHostNotices(sql: Sql, now: number = Date.now()): Promise<number> {
  const cutoff = new Date(now - HOST_NOTICE_KEEP_DAYS * 86_400_000);
  const rows = await sql`delete from host_notices where created_at < ${cutoff} returning id`;
  const staff = await sql`delete from staff_notices where created_at < ${cutoff} returning id`;
  await sql`delete from notice_hidden d where d.hidden_at < ${cutoff} and not exists (
    select 1 from tg_chats t where d.notice_id = 'wait-' || t.client_id
      and d.notice_at = date_trunc('milliseconds', t.waiting_since)
  )`;
  return rows.length + staff.length;
}

/** Уведомление о клиенте (не о мероприятии): «клиента забрал себе …». Без имени и телефона клиента. Себе — не пишем. */
export async function recordStaffNotice(
  sql: Sql,
  input: { userId: string; clientId: string | null; kind: string; title: string; line: string; by: { id: string } },
): Promise<void> {
  if (!input.userId || input.userId === input.by.id) return;
  await sql`insert into staff_notices (id, user_id, client_id, kind, title, line)
    values (${randomBytes(12).toString("base64url")}, ${input.userId}, ${input.clientId}, ${input.kind}, ${input.title.slice(0, 200)}, ${input.line.slice(0, 200)})`;
}

/** Строка мероприятия в колокольчике: «Свадьба — пятница, 20 ноября, 18:00–23:00». */
export function hostNoticeName(title: string, day: string, start: number, end: number): string {
  return `${title || "Мероприятие"} — ${dayTitle(day)}, ${rangeLabel(start, end)}`;
}

/** Первая строка обращения — коротко для списка. */
export function noticeLine(summary: string): string {
  const first = summary.split("\n").find((l) => l.trim()) ?? "";
  return first.length > 120 ? `${first.slice(0, 119)}…` : first;
}

export interface NoticesOptions {
  sql: Sql;
  isSite?: (request: FastifyRequest) => boolean;
}

type Member = { id: string; clients: boolean };
type FeedNotice = Notice & { hidden: boolean };

export function registerNotices(app: FastifyInstance, options: NoticesOptions): void {
  const { sql } = options;
  app.register(async (api) => {
    api.addHook("onRequest", apiGuard(options.isSite));

    async function member(request: FastifyRequest, reply: FastifyReply): Promise<Member | null> {
      const user = await sessionUser(sql, request, reply);
      if (!user) {
        reply.code(401).send({ error: "unauthenticated" });
        return null;
      }
      if (!permissions.canSeeNotices(actorOf(user))) {
        reply.code(403).send({ error: "permission-denied" });
        return null;
      }
      return { id: user.id, clients: permissions.canManageClients(actorOf(user)) };
    }

    async function loadState(who: Member): Promise<NoticesState> {
      const uid = who.id;
      const [seen] = await sql<{ seen_at: Date }[]>`select seen_at from notice_seen where user_id = ${uid}`;
      const since = seen?.seen_at ?? new Date(Date.now() - FIRST_UNREAD_HOURS * 3_600_000);
      // Скрытые строки не занимают место в лимите активных, но остаются доступны для восстановления.
      const mine = await sql<{ id: string; event_id: string; kind: string; title: string; day: string; start_min: number; end_min: number; by_name: string; created_at: Date; hidden: boolean }[]>`
        select * from (
          select h.id, h.event_id, h.kind, h.title, to_char(h.day, 'YYYY-MM-DD') as day, h.start_min, h.end_min, h.by_name, h.created_at,
            d.notice_id is not null as hidden,
            row_number() over (partition by (d.notice_id is not null) order by h.created_at desc, h.id) as position
          from host_notices h left join notice_hidden d on d.user_id = h.user_id and d.notice_id = 'ev-' || h.id
            and d.notice_at = date_trunc('milliseconds', h.created_at)
          where h.user_id = ${uid} and h.created_at > now() - make_interval(days => ${NOTICE_DAYS})
        ) ranked where hidden or position <= ${NOTICE_LIMIT}`;
      const feed: FeedNotice[] = mine.map(
        (r): FeedNotice => ({
          id: `ev-${r.id}`,
          clientId: "",
          eventId: r.event_id,
          kind: "event",
          title: isHostNoticeKind(r.kind) ? HOST_NOTICE_TITLES[r.kind] : "Мероприятие",
          name: hostNoticeName(r.title, r.day, r.start_min, r.end_min),
          line: r.by_name
            ? r.kind === "created"
              ? `Назначил(а): ${r.by_name}`
              : r.kind === "prepaid"
                ? `Отметил(а): ${r.by_name}`
                : r.kind === "refund"
                  ? `Запросил(а): ${r.by_name}`
                  : r.kind === "refunded"
                    ? `Вернул(а): ${r.by_name}`
                    : r.kind === "accepted" || r.kind === "unaccepted" || r.kind === "declined" || r.kind === "debt"
                      ? `Ведущий: ${r.by_name}`
                      : r.kind === "held"
                        ? `Отметил(а): ${r.by_name}`
                        : r.kind === "call" || r.kind === "noplace"
                          ? ""
                          : `Кто: ${r.by_name}`
            : "",
          at: r.created_at.getTime(),
          unread: r.created_at > since,
          hidden: r.hidden,
        }),
      );
      // «Клиента забрал себе …» (кто взял — тот и ведёт): своя таблица, ссылка — на карточку клиента.
      const staff = await sql<{ id: string; client_id: string | null; title: string; line: string; created_at: Date; hidden: boolean }[]>`
        select * from (
          select s.id, s.client_id, s.title, s.line, s.created_at, d.notice_id is not null as hidden,
            row_number() over (partition by (d.notice_id is not null) order by s.created_at desc, s.id) as position
          from staff_notices s left join notice_hidden d on d.user_id = s.user_id and d.notice_id = 'st-' || s.id
            and d.notice_at = date_trunc('milliseconds', s.created_at)
          where s.user_id = ${uid} and s.created_at > now() - make_interval(days => ${NOTICE_DAYS})
        ) ranked where hidden or position <= ${NOTICE_LIMIT}`;
      for (const r of staff) {
        feed.push({ id: `st-${r.id}`, clientId: r.client_id ?? "", kind: "client", title: r.title, name: "", line: r.line, at: r.created_at.getTime(), unread: r.created_at > since, hidden: r.hidden });
      }
      if (who.clients) feed.push(...await loadClientItems(uid, since));

      const active: Notice[] = [];
      const hidden: Notice[] = [];
      for (const { hidden: isHidden, ...notice } of feed.sort((a, b) => b.at - a.at)) {
        if (isHidden) hidden.push({ ...notice, unread: false });
        else active.push(notice);
      }
      // Ждущие ответа, как раньше, наверху, и самые давние из них — первыми.
      const items = [...active.filter((n) => n.kind === "waiting").reverse(), ...active.filter((n) => n.kind !== "waiting").slice(0, NOTICE_LIMIT)];
      return { unread: items.filter((n) => n.unread).length, items, hidden };
    }

    async function loadClientItems(uid: string, since: Date): Promise<FeedNotice[]> {
      const rows = await sql<{ id: string; client_id: string; source: string; summary: string; created_at: Date; name: string; phone: string; hidden: boolean }[]>`
        select * from (
          select h.id, h.client_id, h.source, h.summary, h.created_at, c.name, c.phone, d.notice_id is not null as hidden,
            row_number() over (partition by (d.notice_id is not null) order by h.created_at desc, h.id) as position
          from client_contacts h join clients c on c.id = h.client_id
          left join notice_hidden d on d.user_id = ${uid} and d.notice_id = h.id
            and d.notice_at = date_trunc('milliseconds', h.created_at)
          where h.source in ${sql(NOTICE_SOURCES)} and c.archived_at is null
            and h.created_at > now() - make_interval(days => ${NOTICE_DAYS})
        ) ranked where hidden or position <= ${NOTICE_LIMIT}`;
      const waiting = await sql<{ client_id: string; since: Date; name: string; phone: string; hidden: boolean }[]>`
        with waiting as (
          select t.client_id, min(t.waiting_since) as since, c.name, c.phone
          from tg_chats t join clients c on c.id = t.client_id
          where t.waiting_since < now() - make_interval(mins => ${WAIT_MINUTES}) and c.archived_at is null
          group by t.client_id, c.name, c.phone
        )
        select w.client_id, w.since, w.name, w.phone, d.notice_id is not null as hidden
        from waiting w left join notice_hidden d on d.user_id = ${uid} and d.notice_id = 'wait-' || w.client_id
          and d.notice_at = date_trunc('milliseconds', w.since)`;
      return [
        ...waiting.map(
          (w): FeedNotice => ({
            id: `wait-${w.client_id}`,
            clientId: w.client_id,
            kind: "waiting",
            title: "Ждёт ответа в Telegram",
            name: w.name || w.phone || "Клиент",
            line: "",
            at: w.since.getTime(),
            unread: true,
            hidden: w.hidden,
          }),
        ),
        ...rows.map(
          (r): FeedNotice => ({
            id: r.id,
            clientId: r.client_id,
            kind: "new",
            title: SOURCE_TITLES[r.source as ClientSource] ?? "Обращение",
            name: r.name || r.phone || "Клиент",
            line: noticeLine(r.summary),
            at: r.created_at.getTime(),
            unread: r.created_at > since,
            hidden: r.hidden,
          }),
        ),
      ];
    }

    api.get("/api/notices", async (request, reply) => {
      const who = await member(request, reply);
      if (!who) return reply;
      return reply.header("cache-control", "no-store").send(await loadState(who));
    });

    api.post<{ Body: { id?: unknown; at?: unknown; hidden?: unknown } }>("/api/notices/hidden", { bodyLimit: 1024 }, async (request, reply) => {
      const who = await member(request, reply);
      if (!who) return reply;
      const { id, at, hidden } = request.body ?? {};
      if (typeof id !== "string" || !/^[\w-]{1,160}$/.test(id) || typeof at !== "number" || !Number.isSafeInteger(at)
        || at <= 0 || at > 8_640_000_000_000_000 || typeof hidden !== "boolean") {
        return reply.code(400).send({ error: "invalid-argument" });
      }
      const date = new Date(at);
      if (hidden) {
        // Сохраняем только строку, которую сотрудник может видеть. Повторный запрос возвращает текущее состояние.
        const state = await loadState(who);
        const matches = (n: Notice) => n.id === id && n.at === at;
        if (state.hidden.some(matches)) return reply.header("cache-control", "no-store").send(state);
        if (!state.items.some(matches)) return reply.code(404).send({ error: "not-found" });
        await sql`insert into notice_hidden (user_id, notice_id, notice_at) values (${who.id}, ${id}, ${date})
          on conflict do nothing`;
      } else {
        await sql`delete from notice_hidden where user_id = ${who.id} and notice_id = ${id} and notice_at = ${date}`;
      }
      return reply.header("cache-control", "no-store").send(await loadState(who));
    });

    // Открыл колокольчик — всё, что пришло до этого, прочитано (ждущие ответа остаются, пока им не ответят).
    api.post("/api/notices/seen", { bodyLimit: 1024 }, async (request, reply) => {
      const who = await member(request, reply);
      if (!who) return reply;
      await sql`insert into notice_seen (user_id, seen_at) values (${who.id}, now())
        on conflict (user_id) do update set seen_at = now()`;
      request.log.info({ notices: "seen" }, "notices");
      return { ok: true };
    });
  });
}
