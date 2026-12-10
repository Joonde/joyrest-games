import type { Tariff } from "./agencyStaff";
import type { EventProgram } from "./eventProgram";

export const FINANCE_UNIT_LIMIT = 10_000_000_000;
export const FINANCE_QUANTITY_LIMIT = 100_000;
export const FINANCE_MINUTES_LIMIT = 6_000;
export const FINANCE_ROW_LIMIT = 200;
const TOTAL_LIMIT = 10_000_000_000_000n;
const PERCENT = 10_000n;

export type Money = number | null;
export type FinanceRole = "host" | "sales" | "other";
export type PriceSourceKind = "program" | "bundle" | "addon" | "extension";

export interface PriceSelection {
  kind: PriceSourceKind;
  id: string;
  day: string | null;
  tier: number;
  level: string;
  weekend: boolean;
  extras: string[];
  addons: string[];
  extension: number;
}

export interface PriceQuote {
  title: string;
  standard: Money;
  includes: string[];
  detail: string;
  minutes: number | null;
}

export interface FinanceSale extends PriceQuote {
  id: string;
  source: PriceSelection | null;
  agreed: Money;
  quantity: number;
  hourly: boolean;
  allowRepeat: boolean;
}

export type CommissionBase = { kind: "revenue" } | { kind: "lines"; ids: string[] } | { kind: "manual"; amount: Money };

export interface FinancePerson {
  id: string;
  uid: string | null;
  name: string;
  role: FinanceRole;
  minutes: number | null;
  tariff: Tariff | null;
  base: CommissionBase;
  manualTariff: boolean;
}

export interface FinanceExpense {
  id: string;
  title: string;
  category: string;
  note: string;
  kind: "amount" | "percent";
  quantity: number;
  unit: Money;
  basisPoints: number | null;
}

export const EXPENSE_CATEGORIES = ["Транспорт", "Аренда оборудования", "Аренда площадки", "Расходные материалы", "Реквизит", "Подрядчики",
  "Дополнительный персонал", "Питание", "Комиссии платёжных систем", "Резерв", "Налоги и обязательные платежи", "Прочие расходы"] as const;

export interface FinanceInput {
  title: string;
  eventId: string | null;
  day: string | null;
  minutes: number | null;
  guests: number | null;
  program: EventProgram | null;
  sale: FinanceSale[];
  people: FinancePerson[];
  expenses: FinanceExpense[];
  discount: { kind: "amount" | "percent"; value: number } | null;
  agreedTotal: Money;
  targetMargin: number | null;
}

export interface FinanceTotals {
  standard: Money;
  subtotal: Money;
  discount: Money;
  revenue: Money;
  sale: Record<string, Money>;
  people: Record<string, Money>;
  expenses: Record<string, Money>;
  roles: Record<FinanceRole, Money>;
  staffTotal: Money;
  expensesTotal: Money;
  cost: Money;
  profit: Money;
  margin: number | null;
  markup: number | null;
  breakeven: Money;
  suggested: Money;
  targetImpossible: boolean;
}

export interface FinanceDraftSummary { id: string; title: string; eventId: string | null; updatedAt: number; revision: number }
export interface FinanceDraft extends FinanceDraftSummary { data: FinanceInput; totals: FinanceTotals }
export interface FinanceStaff { uid: string; name: string; profession: string; role: FinanceRole; tariff: Tariff | null }
export interface FinanceEventSummary { id: string; title: string; day: string; cancelled: boolean }
export interface FinanceEventSeed extends FinanceEventSummary {
  minutes: number;
  guests: number | null;
  price: Money;
  program: EventProgram | null;
  person: FinanceStaff;
  selection: PriceSelection | null;
}

export interface FinanceCatalog {
  formats: { id: string; name: string }[];
  bundles: { id: string; name: string; price: number }[];
  addons: { id: string; name: string }[];
  levels: { id: string; name: string }[];
  tiers: number[];
  extensions: { id: string; name: string; hours: number }[];
  maxExtras: number;
}

export function newFinanceInput(): FinanceInput {
  return { title: "", eventId: null, day: null, minutes: null, guests: null, program: null,
    sale: [], people: [], expenses: [], discount: null, agreedTotal: null, targetMargin: null };
}

export function repeatedSaleIds(rows: readonly FinanceSale[]): string[] {
  const seen = new Set<string>();
  const repeated: string[] = [];
  for (const row of rows) {
    if (!row.allowRepeat && row.includes.some((code) => seen.has(code))) repeated.push(row.id);
    for (const code of row.includes) seen.add(code);
  }
  return repeated;
}

function amount(value: bigint): Money {
  return value >= -TOTAL_LIMIT && value <= TOTAL_LIMIT ? Number(value) : null;
}

function round(value: bigint, denominator: bigint): bigint {
  return value < 0n ? -round(-value, denominator) : (value + denominator / 2n) / denominator;
}

function ceil(value: bigint, denominator: bigint): bigint {
  return (value + denominator - 1n) / denominator;
}

function sum(values: readonly Money[]): Money {
  let total = 0n;
  for (const value of values) {
    if (value === null) return null;
    total += BigInt(value);
  }
  return amount(total);
}

function saleTotal(row: FinanceSale, unit: Money): Money {
  if (unit === null || (row.hourly && row.minutes === null)) return null;
  const minutes = row.hourly ? row.minutes ?? 0 : 60;
  return amount(round(BigInt(unit) * BigInt(row.quantity) * BigInt(minutes), 6_000n));
}

interface CostPart { fixed: Money; variable: number }

function personPart(person: FinancePerson, sale: ReadonlyMap<string, Money>): CostPart {
  const tariff = person.tariff;
  if (!tariff) return { fixed: null, variable: 0 };
  if (tariff.kind === "hour") {
    return { fixed: person.minutes === null ? null : amount(round(BigInt(tariff.kopecks) * BigInt(person.minutes), 60n)), variable: 0 };
  }
  const fixed = "kopecks" in tariff ? tariff.kopecks : 0;
  if (!("basisPoints" in tariff)) return { fixed, variable: 0 };
  if (tariff.basisPoints === 0) return { fixed, variable: 0 };
  if (person.base.kind === "revenue") return { fixed, variable: tariff.basisPoints };
  const basis = person.base.kind === "manual" ? person.base.amount
    : person.base.ids.length ? sum(person.base.ids.map((id) => sale.get(id) ?? null)) : null;
  return { fixed: basis === null ? null : amount(BigInt(fixed) + round(BigInt(basis) * BigInt(tariff.basisPoints), PERCENT)), variable: 0 };
}

function expensePart(row: FinanceExpense): CostPart {
  if (row.kind === "percent") return { fixed: row.basisPoints === null ? null : 0, variable: row.basisPoints ?? 0 };
  return { fixed: row.unit === null ? null : amount(round(BigInt(row.unit) * BigInt(row.quantity), 100n)), variable: 0 };
}

function paid(part: CostPart, revenue: Money): Money {
  if (part.fixed === null) return null;
  if (part.variable === 0) return part.fixed;
  return revenue === null ? null : amount(BigInt(part.fixed) + round(BigInt(revenue) * BigInt(part.variable), PERCENT));
}

function minimumPrice(parts: readonly CostPart[], fixed: Money, variable: number, target: number): Money {
  const remainder = PERCENT - BigInt(variable) - BigInt(target);
  if (fixed === null || remainder <= 0n) return null;
  const minimum = ceil(BigInt(fixed) * PERCENT, remainder);
  if (minimum > TOTAL_LIMIT) return null;
  const cost = sum(parts.map((part) => paid(part, Number(minimum))));
  if (cost !== null && (minimum - BigInt(cost)) * PERCENT >= minimum * BigInt(target)) return Number(minimum);
  // Несколько округлённых комиссий иногда дают расход выше непрерывной формулы. Верхняя поправка — полкопейки на строку.
  const commissions = BigInt(parts.filter((p) => p.variable !== 0).length);
  return amount(ceil((2n * BigInt(fixed) + commissions) * PERCENT, 2n * remainder));
}

function ratio(numerator: Money, denominator: Money): number | null {
  return numerator === null || denominator === null || denominator === 0 ? null : amount(round(BigInt(numerator) * PERCENT, BigInt(denominator)));
}

export function calculateFinance(data: FinanceInput): FinanceTotals {
  const repeated = new Set(repeatedSaleIds(data.sale));
  const sale = new Map(data.sale.map((row) => [row.id, repeated.has(row.id) ? null : saleTotal(row, row.agreed ?? row.standard)]));
  const subtotal = data.sale.length ? sum([...sale.values()]) : null;
  const standard = data.sale.length && !repeated.size ? sum(data.sale.map((row) => saleTotal(row, row.standard))) : null;
  const discount = subtotal === null ? null : !data.discount ? 0 : data.discount.kind === "amount" ? Math.min(subtotal, data.discount.value)
    : amount(round(BigInt(subtotal) * BigInt(data.discount.value), PERCENT));
  const revenue = data.agreedTotal ?? (subtotal !== null && discount !== null ? subtotal - discount : null);
  const staff = data.people.map((person) => ({ person, part: personPart(person, sale) }));
  const costs = data.expenses.map((row) => ({ row, part: expensePart(row) }));
  const parts = [...staff.map(({ part }) => part), ...costs.map(({ part }) => part)];
  const people = Object.fromEntries(staff.map(({ person, part }) => [person.id, paid(part, revenue)]));
  const expenses = Object.fromEntries(costs.map(({ row, part }) => [row.id, paid(part, revenue)]));
  const roleTotal = (role: FinanceRole) => sum(data.people.filter((row) => row.role === role).map((row) => people[row.id] ?? null));
  const roles = { host: roleTotal("host"), sales: roleTotal("sales"), other: roleTotal("other") };
  const staffTotal = sum(Object.values(roles));
  const expensesTotal = sum(Object.values(expenses));
  const cost = sum([staffTotal, expensesTotal]);
  const profit = revenue === null || cost === null ? null : revenue - cost;
  const fixed = sum(parts.map((part) => part.fixed));
  const variable = parts.reduce((total, part) => total + part.variable, 0);
  const targetImpossible = data.targetMargin !== null && variable + data.targetMargin >= Number(PERCENT);
  return {
    standard, subtotal, discount, revenue, sale: Object.fromEntries(sale), people, expenses, roles, staffTotal, expensesTotal, cost, profit,
    margin: ratio(profit, revenue), markup: ratio(profit, cost),
    breakeven: minimumPrice(parts, fixed, variable, 0),
    suggested: data.targetMargin === null ? null : minimumPrice(parts, fixed, variable, data.targetMargin), targetImpossible,
  };
}
