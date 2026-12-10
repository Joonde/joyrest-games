import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Sql } from "postgres";
import { calculateFinance, financeComplete, FINANCE_ROW_LIMIT, type FinanceDraft, type FinanceDraftSummary, type FinanceEventSeed,
  type FinanceInput, type FinanceStaff, type FinanceStatus, type FinanceTotals } from "../../src/core/finance";
import { cleanProgram } from "../../src/core/eventProgram";
import { toHundredths } from "../../src/core/agencyStaff";
import { professionOf } from "../../src/core/professions";
import { canManageHosts } from "../../src/data/permissions";
import { actorOf, apiGuard, authenticatedAccount, sessionUser } from "./auth";
import { FINANCE_ID, integer, object, readFinanceInput, readPriceSelection } from "./financeInput";
import { financeCatalog, financeQuote, selectionForEvent } from "./financePricing";
import { readTariff } from "./staff";

interface FinanceOptions { sql: Sql; isSite?: (request: FastifyRequest) => boolean }
interface StaffRow { uid: string; name: string; profession: string | null; access_role: string | null; tariff: unknown }
interface DraftRow { id: string; title: string; event_id: string | null; revision: number; updated_at: Date; created_at: Date | null;
  created_by: string | null; updated_by: string | null; status: FinanceStatus }
interface FullRow extends DraftRow { input: FinanceInput; totals: FinanceTotals }
const UPPER_CYRILLIC = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";
const LOWER_CYRILLIC = UPPER_CYRILLIC.toLocaleLowerCase("ru-RU");
const DRAFT_COLUMNS = ["id", "title", "event_id", "revision", "status", "created_at", "updated_at", "created_by", "updated_by"];

function staffOf(row: StaffRow): FinanceStaff {
  const profession = professionOf(row.profession);
  return { uid: row.uid, name: row.name, profession, accessRole: row.access_role, role: profession === "host" || profession === "sales" ? profession : "other", tariff: readTariff(row.tariff) };
}

function summary(row: DraftRow): FinanceDraftSummary {
  return { id: row.id, title: row.title, eventId: row.event_id, revision: row.revision, status: row.status,
    createdAt: row.created_at?.getTime() ?? null, updatedAt: row.updated_at.getTime(), createdBy: row.created_by, updatedBy: row.updated_by };
}

function draft(row: FullRow): FinanceDraft {
  const data = { ...row.input, eventId: row.event_id };
  // Отсутствующие показатели старых снимков дополняем из сохранённых данных без актуальных цен и ставок.
  const totals = row.totals.automaticRevenue === undefined ? { ...calculateFinance(data), ...row.totals } : row.totals;
  return { ...summary(row), data, totals };
}

export function registerFinance(app: FastifyInstance, { sql, isSite }: FinanceOptions) {
  app.register(async (api) => {
    api.addHook("onRequest", apiGuard(isSite));
    api.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const session = await sessionUser(sql, request, reply);
      if (!session) return reply.code(401).send({ error: "unauthenticated" });
      if (!canManageHosts(actorOf(session))) return reply.code(403).send({ error: "permission-denied" });
    });

    api.get("/api/finance/context", async () => {
      const people = await sql<StaffRow[]>`
        select id as uid, name, profession, access_role, agency_profile->'tariff' as tariff from users where active order by name, id`;
      return { people: people.map(staffOf), catalog: financeCatalog };
    });

    api.get<{ Querystring: { q?: string } }>("/api/finance/events", async (request) => {
      const q = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 100).toLocaleLowerCase("ru-RU") : "";
      return { events: await sql<{ id: string; title: string; day: string; cancelled: boolean }[]>`
        select id, title, to_char(day, 'YYYY-MM-DD') as day, (cancelled_at is not null) as cancelled from events
        where ${q} = '' or position(${q} in translate(lower(title || ' ' || to_char(day, 'YYYY-MM-DD')), ${UPPER_CYRILLIC}, ${LOWER_CYRILLIC})) > 0
        order by day desc, start_min desc, id limit 150` };
    });

    api.get<{ Params: { id: string } }>("/api/finance/events/:id", async (request, reply) => {
      const id = request.params.id;
      if (!FINANCE_ID.test(id)) return reply.code(404).send({ error: "not-found" });
      const [row] = await sql<(StaffRow & {
        id: string; title: string; day: string; minutes: number; guests: number | null; cancelled: boolean; price: string | null; program: unknown;
      })[]>`
        select e.id, e.title, to_char(e.day, 'YYYY-MM-DD') as day, (e.end_min - e.start_min)::int as minutes, e.guests,
          (e.cancelled_at is not null) as cancelled, e.price::text, e.program, u.id as uid, u.name, u.profession, u.access_role, u.agency_profile->'tariff' as tariff
        from events e join users u on u.id = e.host_id where e.id = ${id}`;
      if (!row) return reply.code(404).send({ error: "not-found" });
      const program = cleanProgram(row.program);
      const result: FinanceEventSeed = { id, title: row.title || "Мероприятие", day: row.day, minutes: row.minutes, guests: row.guests,
        price: row.price === null ? null : toHundredths(row.price), program, cancelled: row.cancelled,
        person: staffOf(row), selection: selectionForEvent(program, row.day, row.guests) };
      return result;
    });

    api.post<{ Body: unknown }>("/api/finance/quotes", { bodyLimit: 160_000 }, async (request, reply) => {
      const input = object(request.body)?.selections;
      if (!Array.isArray(input) || input.length === 0 || input.length > FINANCE_ROW_LIMIT) return reply.code(400).send({ error: "invalid-argument" });
      const selections = input.map(readPriceSelection);
      if (selections.some((selection) => selection === null)) return reply.code(400).send({ error: "invalid-argument" });
      return { quotes: selections.map((selection) => selection && financeQuote(selection)) };
    });

    api.get<{ Querystring: { q?: string; skip?: string } }>("/api/finance/drafts", async (request, reply) => {
      const q = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 100).toLocaleLowerCase("ru-RU") : "";
      const skip = Number(request.query.skip ?? 0);
      if (!integer(skip, 100_000)) return reply.code(400).send({ error: "invalid-argument" });
      const rows = await sql<DraftRow[]>`
        select ${sql(DRAFT_COLUMNS)} from agency_finance_drafts
        where ${q} = '' or position(${q} in translate(lower(title), ${UPPER_CYRILLIC}, ${LOWER_CYRILLIC})) > 0
        order by updated_at desc, id limit 51 offset ${skip}`;
      return { drafts: rows.slice(0, 50).map(summary), more: rows.length > 50 };
    });

    api.get<{ Params: { id: string } }>("/api/finance/drafts/:id", async (request, reply) => {
      const id = request.params.id;
      if (!FINANCE_ID.test(id)) return reply.code(404).send({ error: "not-found" });
      const [row] = await sql<FullRow[]>`select ${sql(DRAFT_COLUMNS)}, input, totals from agency_finance_drafts where id = ${id}`;
      return row ? draft(row) : reply.code(404).send({ error: "not-found" });
    });

    api.put<{ Params: { id: string }; Body: unknown }>("/api/finance/drafts/:id", { bodyLimit: 750_000 }, async (request, reply) => {
      const id = request.params.id;
      const body = object(request.body);
      const input = readFinanceInput(body?.data);
      const revision = body?.revision;
      const status = body?.status ?? "draft";
      if (!FINANCE_ID.test(id) || !input || !integer(revision, 2_000_000_000) || (status !== "draft" && status !== "ready")) return reply.code(400).send({ error: "invalid-argument" });
      const totals = calculateFinance(input);
      if (status === "ready" && !financeComplete(input, totals)) return reply.code(422).send({ error: "finance-incomplete" });
      const ownerId = authenticatedAccount(request);
      if (!ownerId) return reply.code(401).send({ error: "unauthenticated" });
      const saved = await sql.begin(async (tx): Promise<FullRow | "event-missing" | "conflict"> => {
        if (input.eventId !== null && !(await tx`select id from events where id = ${input.eventId} for key share`).length) return "event-missing" as const;
        const rows = revision === 0
          ? await tx<FullRow[]>`insert into agency_finance_drafts (id, title, event_id, input, totals, created_by, updated_by, status)
              values (${id}, ${input.title}, ${input.eventId}, ${tx.json(input as never)}, ${tx.json(totals as never)}, ${ownerId}, ${ownerId}, ${status})
              on conflict (id) do nothing returning ${tx(DRAFT_COLUMNS)}, input, totals`
          : await tx<FullRow[]>`update agency_finance_drafts set title = ${input.title}, event_id = ${input.eventId},
              input = ${tx.json(input as never)}, totals = ${tx.json(totals as never)}, revision = revision + 1, updated_at = now(), updated_by = ${ownerId}, status = ${status}
              where id = ${id} and revision = ${revision} returning ${tx(DRAFT_COLUMNS)}, input, totals`;
        return rows.length ? rows[0]! : "conflict";
      });
      if (saved === "event-missing") return reply.code(404).send({ error: "event-not-found" });
      return saved === "conflict" ? reply.code(409).send({ error: "conflict" }) : draft(saved);
    });

    api.delete<{ Params: { id: string }; Querystring: { revision?: string } }>("/api/finance/drafts/:id", async (request, reply) => {
      const id = request.params.id;
      const revision = Number(request.query.revision ?? NaN);
      if (!FINANCE_ID.test(id) || revision === 0 || !integer(revision, 2_000_000_000)) return reply.code(400).send({ error: "invalid-argument" });
      const gone = await sql`delete from agency_finance_drafts where id = ${id} and revision = ${revision} returning id`;
      return gone.length ? { ok: true } : reply.code(409).send({ error: "conflict" });
    });
  });
}
