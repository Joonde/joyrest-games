import { dayIndex } from "../../src/core/calendar";
import { cleanProgram } from "../../src/core/eventProgram";
import { FINANCE_MINUTES_LIMIT, FINANCE_QUANTITY_LIMIT, FINANCE_ROW_LIMIT, FINANCE_UNIT_LIMIT, repeatedSaleIds, type CommissionBase,
  type FinanceExpense, type FinanceInput, type FinancePerson, type FinanceSale, type PriceSelection } from "../../src/core/finance";
import { readTariff } from "./staff";

export const FINANCE_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const CODE = /^(?:[a-zA-Z0-9_-]+:)?[a-zA-Z0-9_-]+$/;

export function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function integer(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= limit;
}

function nullableInteger(value: unknown, limit: number): value is number | null {
  return value === null || integer(value, limit);
}

function text(value: unknown, limit: number): string | null {
  return typeof value === "string" && value.length <= limit ? value.trim() : null;
}

function date(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && dayIndex(value) !== null);
}

function codes(value: unknown, limit: number, pattern = CODE): string[] | null {
  return Array.isArray(value) && value.length <= limit && value.every((part) => typeof part === "string" && part.length <= 64 && pattern.test(part))
    ? [...new Set<string>(value)] : null;
}

export function readPriceSelection(value: unknown): PriceSelection | null {
  const raw = object(value);
  if (!raw) return null;
  const { kind, id, day, tier, guests, level, weekend, extras, addons, extension } = raw;
  const otherFormats = codes(extras, 8, FINANCE_ID);
  const extrasList = codes(addons, 20, FINANCE_ID);
  if ((kind !== "program" && kind !== "bundle" && kind !== "addon" && kind !== "extension") ||
    typeof id !== "string" || !FINANCE_ID.test(id) || !date(day) || !integer(tier, 40) || typeof level !== "string" || !FINANCE_ID.test(level) ||
    (guests !== undefined && !nullableInteger(guests, 10_000)) || typeof weekend !== "boolean" ||
    !otherFormats || !extrasList || !integer(extension, 30)) return null;
  return { kind, id, day, tier, ...(guests === undefined ? {} : { guests }), level, weekend, extras: otherFormats, addons: extrasList, extension };
}

function readSale(value: unknown): FinanceSale | null {
  const row = object(value);
  if (!row) return null;
  const { id, standard, agreed, minutes, quantity, hourly, allowRepeat } = row;
  const source = row.source === null ? null : readPriceSelection(row.source);
  const title = text(row.title, 160);
  const detail = text(row.detail, 300);
  const includes = codes(row.includes, 40);
  if (typeof id !== "string" || !FINANCE_ID.test(id) || title === null || detail === null || !includes ||
    (row.source !== null && !source) || !nullableInteger(standard, FINANCE_UNIT_LIMIT) || !nullableInteger(agreed, FINANCE_UNIT_LIMIT) ||
    !nullableInteger(minutes, FINANCE_MINUTES_LIMIT) || !nullableInteger(quantity, FINANCE_QUANTITY_LIMIT) ||
    typeof hourly !== "boolean" || typeof allowRepeat !== "boolean") return null;
  return { id, title, detail, source, includes, standard, agreed, minutes, quantity, hourly, allowRepeat };
}

function readBase(value: unknown): CommissionBase | null {
  const raw = object(value);
  if (!raw) return null;
  if (raw.kind === "revenue") return { kind: "revenue" };
  if (raw.kind === "manual" && nullableInteger(raw.amount, FINANCE_UNIT_LIMIT)) return { kind: "manual", amount: raw.amount };
  if (raw.kind !== "lines") return null;
  const ids = codes(raw.ids, FINANCE_ROW_LIMIT, FINANCE_ID);
  return ids ? { kind: "lines", ids } : null;
}

function readPerson(value: unknown): FinancePerson | null {
  const row = object(value);
  if (!row) return null;
  const { id, uid, role, minutes, hours, manualTariff } = row;
  const name = text(row.name, 120);
  const tariff = readTariff(row.tariff);
  const base = readBase(row.base);
  const profession = row.profession === undefined ? undefined : text(row.profession, 64);
  const accessRole = row.accessRole === undefined || row.accessRole === null ? row.accessRole : text(row.accessRole, 64);
  if (typeof id !== "string" || !FINANCE_ID.test(id) || (uid !== null && (typeof uid !== "string" || !FINANCE_ID.test(uid))) ||
    (role !== "host" && role !== "sales" && role !== "other") || name === null || !nullableInteger(minutes, FINANCE_MINUTES_LIMIT) ||
    (hours !== undefined && !nullableInteger(hours, FINANCE_MINUTES_LIMIT * 100 / 60)) || profession === null ||
    (row.accessRole !== undefined && row.accessRole !== null && accessRole === null) || (row.tariff !== null && !tariff) || !base || typeof manualTariff !== "boolean") return null;
  let extraPay: FinancePerson["extraPay"];
  if (row.extraPay !== undefined) {
    const raw = object(row.extraPay);
    const note = text(raw?.note, 500);
    if (!raw || note === null || !integer(raw.extra, FINANCE_UNIT_LIMIT) || !integer(raw.bonus, FINANCE_UNIT_LIMIT) ||
      typeof raw.correction !== "number" || !integer(Math.abs(raw.correction), FINANCE_UNIT_LIMIT)) return null;
    extraPay = { extra: raw.extra, bonus: raw.bonus, correction: raw.correction, note };
  }
  return { id, uid, role, name, minutes, ...(hours === undefined ? {} : { hours }), profession, accessRole, tariff, base, manualTariff, extraPay };
}

function readExpense(value: unknown): FinanceExpense | null {
  const row = object(value);
  if (!row) return null;
  const { id, kind, quantity, unit, basisPoints } = row;
  const title = text(row.title, 120);
  const category = text(row.category, 100);
  const note = text(row.note, 500);
  if (typeof id !== "string" || !FINANCE_ID.test(id) || (kind !== "amount" && kind !== "percent") ||
    !nullableInteger(quantity, FINANCE_QUANTITY_LIMIT) || !nullableInteger(unit, FINANCE_UNIT_LIMIT) || !nullableInteger(basisPoints, 10_000) ||
    title === null || category === null || note === null) return null;
  return { id, title, category, note, kind, quantity, unit, basisPoints };
}

function rows<T extends { id: string }>(value: unknown, parse: (raw: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > FINANCE_ROW_LIMIT) return null;
  const ids = new Set<string>();
  const result: T[] = [];
  for (const raw of value) {
    const row = parse(raw);
    if (!row || ids.has(row.id)) return null;
    ids.add(row.id);
    result.push(row);
  }
  return result;
}

export function readFinanceInput(value: unknown): FinanceInput | null {
  const raw = object(value);
  if (!raw) return null;
  const { eventId, day, minutes, guests, agreedTotal, targetMargin } = raw;
  const targetProfit = raw.targetProfit === undefined ? null : raw.targetProfit;
  const note = raw.note === undefined ? "" : text(raw.note, 1_000);
  const title = text(raw.title, 160);
  const sale = rows(raw.sale, readSale);
  const people = rows(raw.people, readPerson);
  const expenses = rows(raw.expenses, readExpense);
  const discount = object(raw.discount);
  if (title === null || !title || (eventId !== null && (typeof eventId !== "string" || !FINANCE_ID.test(eventId))) ||
    !date(day) || !nullableInteger(minutes, FINANCE_MINUTES_LIMIT) || !nullableInteger(guests, 10_000) || !sale || !people || !expenses ||
    !nullableInteger(agreedTotal, FINANCE_UNIT_LIMIT) || !nullableInteger(targetMargin, 10_000) || !nullableInteger(targetProfit, FINANCE_UNIT_LIMIT) ||
    note === null || repeatedSaleIds(sale).length !== 0) return null;
  if (raw.discount !== null && (!discount || (discount.kind !== "amount" && discount.kind !== "percent") ||
      (discount.direction !== undefined && discount.direction !== "markup" && discount.direction !== "discount") ||
      !integer(discount.value, discount.kind === "percent" ? 10_000 : FINANCE_UNIT_LIMIT))) return null;
  const discountValue: FinanceInput["discount"] = discount ? {
    kind: discount.kind as "amount" | "percent", value: discount.value as number, direction: discount.direction === "markup" ? "markup" : "discount",
  } : null;
  return { title, eventId, day, minutes, guests, program: cleanProgram(raw.program), sale, people, expenses, discount: discountValue, agreedTotal, targetMargin, targetProfit, note };
}
