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
export type FinanceStatus = "draft" | "ready";
export type ProfitState = "unknown" | "profit" | "warning" | "loss";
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
  /** Сотые доли часа. Старые расчёты продолжают хранить минуты. */
  hours?: number | null;
  profession?: string;
  accessRole?: string | null;
  tariff: Tariff | null;
  base: CommissionBase;
  manualTariff: boolean;
  extraPay?: { extra: number; bonus: number; correction: number; note: string };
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

export const EXPENSE_CATEGORIES = ["Транспорт", "Такси", "Аренда оборудования", "Аренда площадки", "Реквизит", "Расходные материалы",
  "Питание сотрудников", "Оплата подрядчиков", "Техническое сопровождение", "Комиссии платёжных систем", "Налоги", "Непредвиденные расходы", "Прочие расходы"] as const;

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
  discount: { kind: "amount" | "percent"; value: number; direction?: "discount" | "markup" } | null;
  agreedTotal: Money;
  targetMargin: number | null;
  targetProfit?: Money;
  note?: string;
}

export interface FinanceTotals {
  standard: Money;
  subtotal: Money;
  discount: Money;
  adjustment: Money;
  automaticRevenue: Money;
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
  suggestedProfit: Money;
  recommended: Money;
  targetImpossible: boolean;
  profitTargetImpossible: boolean;
  negativePayments: string[];
}

export interface FinanceDraftSummary {
  id: string; title: string; eventId: string | null; createdAt: number | null; updatedAt: number;
  createdBy: string | null; updatedBy: string | null; revision: number; status: FinanceStatus;
}
export interface FinanceDraft extends FinanceDraftSummary { data: FinanceInput; totals: FinanceTotals }
export interface FinanceStaff { uid: string; name: string; profession: string; accessRole: string | null; role: FinanceRole; tariff: Tariff | null }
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
    sale: [], people: [], expenses: [], discount: null, agreedTotal: null, targetMargin: null, targetProfit: null, note: "" };
}

export const NO_EXTRA_PAY = { extra: 0, bonus: 0, correction: 0, note: "" } as const;

export function profitState(totals: FinanceTotals, threshold: number | null): ProfitState {
  const { profit, revenue } = totals;
  if (profit === null) return "unknown";
  if (profit < 0) return "loss";
  if (profit === 0 || (threshold !== null && revenue !== null && BigInt(profit) * PERCENT < BigInt(revenue) * BigInt(threshold))) return "warning";
  return "profit";
}

export function financeComplete(data: FinanceInput, totals: FinanceTotals): boolean {
  return !!data.title.trim() && totals.revenue !== null && totals.cost !== null &&
    data.sale.every((row) => !!row.title.trim() && totals.sale[row.id] != null) &&
    data.people.every((row) => !!row.name.trim() && totals.people[row.id] != null) &&
    data.expenses.every((row) => !!row.title.trim() && !!row.category.trim() && totals.expenses[row.id] != null);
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
  const extra = person.extraPay ?? NO_EXTRA_PAY;
  const change = BigInt(extra.extra) + BigInt(extra.bonus) + BigInt(extra.correction);
  if (tariff.kind === "hour") {
    const time = person.hours === undefined ? person.minutes : person.hours;
    const denominator = person.hours === undefined ? 60n : 100n;
    return { fixed: time === null ? null : amount(round(BigInt(tariff.kopecks) * BigInt(time), denominator) + change), variable: 0 };
  }
  const fixed = amount(BigInt("kopecks" in tariff ? tariff.kopecks : 0) + change);
  if (fixed === null) return { fixed: null, variable: 0 };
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

function rawPaid(part: CostPart, revenue: Money): Money {
  if (part.fixed === null) return null;
  if (part.variable === 0) return part.fixed;
  return revenue === null ? null : amount(BigInt(part.fixed) + round(BigInt(revenue) * BigInt(part.variable), PERCENT));
}

function paid(part: CostPart, revenue: Money): Money {
  const value = rawPaid(part, revenue);
  return value !== null && value >= 0 ? value : null;
}

function minimumPrice(parts: readonly CostPart[], fixed: Money, variable: number, targetMargin: number, targetProfit = 0, bufferedOnly = false): Money {
  const remainder = PERCENT - BigInt(variable) - BigInt(targetMargin);
  if (fixed === null || remainder <= 0n) return null;
  const required = BigInt(fixed) + BigInt(targetProfit);
  let minimum = required > 0n ? ceil(required * PERCENT, remainder) : 0n;
  for (const part of parts) {
    if (part.fixed === null || part.fixed >= 0) continue;
    if (part.variable === 0) return null;
    // Учитываем первую цену, при которой удержание по строке укладывается в округлённую выплату.
    const threshold = ceil(-BigInt(part.fixed) * PERCENT - PERCENT / 2n, BigInt(part.variable));
    if (threshold > minimum) minimum = threshold;
  }
  if (minimum > TOTAL_LIMIT) return null;
  const cost = sum(parts.map((part) => paid(part, Number(minimum))));
  if (!bufferedOnly && cost !== null && (minimum - BigInt(cost) - BigInt(targetProfit)) * PERCENT >= minimum * BigInt(targetMargin)) return Number(minimum);
  // Несколько округлённых комиссий иногда дают расход выше непрерывной формулы. Верхняя поправка — полкопейки на строку.
  const commissions = BigInt(parts.filter((p) => p.variable !== 0).length);
  const buffered = 2n * required + commissions;
  const rounded = buffered > 0n ? ceil(buffered * PERCENT, 2n * remainder) : 0n;
  return amount(rounded > minimum ? rounded : minimum);
}

function ratio(numerator: Money, denominator: Money): number | null {
  return numerator === null || denominator === null || denominator === 0 ? null : amount(round(BigInt(numerator) * PERCENT, BigInt(denominator)));
}

export function calculateFinance(data: FinanceInput): FinanceTotals {
  const repeated = new Set(repeatedSaleIds(data.sale));
  const sale = new Map(data.sale.map((row) => [row.id, repeated.has(row.id) ? null : saleTotal(row, row.agreed ?? row.standard)]));
  const subtotal = data.sale.length ? sum([...sale.values()]) : null;
  const standard = data.sale.length && !repeated.size ? sum(data.sale.map((row) => saleTotal(row, row.standard))) : null;
  const change = subtotal === null ? null : !data.discount ? 0 : data.discount.kind === "amount" ? data.discount.value
    : amount(round(BigInt(subtotal) * BigInt(data.discount.value), PERCENT));
  const markup = data.discount?.direction === "markup";
  const adjustment = change === null || subtotal === null ? null : markup ? change : -Math.min(subtotal, change);
  const automaticRevenue = subtotal !== null && adjustment !== null ? amount(BigInt(subtotal) + BigInt(adjustment)) : null;
  const revenue = data.agreedTotal ?? automaticRevenue;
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
  const targetProfit = data.targetProfit ?? null;
  const suggested = data.targetMargin === null ? null : minimumPrice(parts, fixed, variable, data.targetMargin);
  const suggestedProfit = targetProfit === null ? null : minimumPrice(parts, fixed, variable, 0, targetProfit);
  let recommended = (targetProfit !== null && suggestedProfit === null) || (data.targetMargin !== null && suggested === null) ||
    (suggestedProfit === null && suggested === null) ? null : Math.max(suggested ?? 0, suggestedProfit ?? 0);
  if (recommended !== null && targetProfit !== null && data.targetMargin !== null) {
    const estimated = sum(parts.map((part) => paid(part, recommended)));
    const profitAtRecommendation = estimated === null ? null : recommended - estimated;
    if (profitAtRecommendation === null || profitAtRecommendation < targetProfit ||
      BigInt(profitAtRecommendation) * PERCENT < BigInt(recommended) * BigInt(data.targetMargin)) {
      const byMargin = minimumPrice(parts, fixed, variable, data.targetMargin, 0, true);
      const byProfit = minimumPrice(parts, fixed, variable, 0, targetProfit, true);
      recommended = byMargin === null || byProfit === null ? null : Math.max(byMargin, byProfit);
    }
  }
  const negativePayments = staff.filter(({ part }) => {
    const value = rawPaid(part, revenue);
    return value !== null && value < 0;
  }).map(({ person }) => person.id);
  return {
    standard, subtotal, discount: adjustment === null ? null : Math.max(0, -adjustment), adjustment, automaticRevenue,
    revenue, sale: Object.fromEntries(sale), people, expenses, roles, staffTotal, expensesTotal, cost, profit,
    margin: ratio(profit, revenue), markup: ratio(profit, cost),
    breakeven: minimumPrice(parts, fixed, variable, 0), suggested, suggestedProfit, recommended, targetImpossible,
    profitTargetImpossible: targetProfit !== null && variable >= Number(PERCENT), negativePayments,
  };
}
