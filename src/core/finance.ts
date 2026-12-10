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
  guests?: number | null;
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
  quantity: number | null;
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
  quantity: number | null;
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
  bundles: { id: string; name: string; price: number; maxGuests?: number }[];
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
  if (unit === null || row.quantity === null || (row.hourly && row.minutes === null)) return null;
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
  return { fixed: row.unit === null || row.quantity === null ? null : amount(round(BigInt(row.unit) * BigInt(row.quantity), 100n)), variable: 0 };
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

function priceBasis(parts: readonly CostPart[]) {
  const fixed = sum(parts.map((part) => part.fixed));
  if (fixed === null) return null;
  let minimumPayablePrice = 0n;
  let commissions = 0;
  let variable = 0;
  const rates = new Map<number, number>();
  for (const part of parts) {
    if (part.variable > 0) {
      commissions++;
      variable += part.variable;
      rates.set(part.variable, (rates.get(part.variable) ?? 0) + 1);
    }
    if (part.fixed !== null && part.fixed < 0) {
      if (part.variable === 0) return null;
      const threshold = ceil(-BigInt(part.fixed) * PERCENT - PERCENT / 2n, BigInt(part.variable));
      if (threshold > minimumPayablePrice) minimumPayablePrice = threshold;
    }
  }
  return { fixed: BigInt(fixed), variable: BigInt(variable), rates, commissions: BigInt(commissions), minimumPayablePrice };
}

function minimumPrice(basis: ReturnType<typeof priceBasis>, targetProfit: number, targetMargin: number | null): Money {
  if (!basis) return null;
  const targets = [{ profit: BigInt(targetProfit), margin: 0n }];
  if (targetMargin) targets.push({ profit: 0n, margin: BigInt(targetMargin) });
  const goals = targets.map((goal) => ({ ...goal, remainder: PERCENT - basis.variable - goal.margin }));
  let first = basis.minimumPayablePrice;
  if (targetMargin !== null && first === 0n) first = 1n;
  for (const goal of goals) {
    // Каждая комиссия может округлиться вниз максимум на полкопейки.
    const optimistic = 2n * (basis.fixed + goal.profit) - basis.commissions;
    if (optimistic > 0n) {
      if (goal.remainder <= 0n) return null;
      const lower = ceil(optimistic * PERCENT, 2n * goal.remainder);
      if (lower > first) first = lower;
    }
  }
  let best = TOTAL_LIMIT + 1n;
  // Через 10 000 копеек каждая округлённая комиссия увеличивается ровно на свою ставку.
  // Для каждого остатка находим первый подходящий период, даже если на соседней копейке прибыль падает.
  prices: for (let price = first; price < best && price < first + PERCENT; price++) {
    const residue = Number(price % PERCENT);
    let variableAtResidue = 0;
    for (const [rate, count] of basis.rates) {
      // Остаток и ставка не больше 10 000. Здесь все целые значения точно представимы.
      variableAtResidue += Math.floor((residue * rate + 5_000) / 10_000) * count;
    }
    const profitAtPrice = price - basis.fixed - (price / PERCENT) * basis.variable - BigInt(variableAtResidue);
    let periods = 0n;
    let lastPeriod: bigint | null = null;
    for (const goal of goals) {
      const deficit = goal.profit * PERCENT + price * goal.margin - profitAtPrice * PERCENT;
      const gain = goal.remainder * PERCENT;
      if (gain <= 0n) {
        if (deficit > 0n) continue prices;
        if (gain < 0n) {
          const last = deficit / gain;
          if (lastPeriod === null || last < lastPeriod) lastPeriod = last;
        }
        continue;
      }
      if (deficit <= 0n) continue;
      const jump = ceil(deficit, gain);
      if (jump > periods) periods = jump;
    }
    if (lastPeriod !== null && periods > lastPeriod) continue;
    const candidate = price + periods * PERCENT;
    if (candidate < best) best = candidate;
  }
  return amount(best);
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
  const basis = priceBasis(parts);
  const targetProfit = data.targetProfit ?? null;
  const suggested = data.targetMargin === null ? null : minimumPrice(basis, 0, data.targetMargin);
  const suggestedProfit = targetProfit === null ? null : minimumPrice(basis, targetProfit, null);
  const recommended = targetProfit !== null && data.targetMargin !== null
    ? minimumPrice(basis, targetProfit, data.targetMargin) : suggested ?? suggestedProfit;
  const negativePayments = staff.filter(({ part }) => {
    const value = rawPaid(part, revenue);
    return value !== null && value < 0;
  }).map(({ person }) => person.id);
  return {
    standard, subtotal, discount: adjustment === null ? null : Math.max(0, -adjustment), adjustment, automaticRevenue,
    revenue, sale: Object.fromEntries(sale), people, expenses, roles, staffTotal, expensesTotal, cost, profit,
    margin: ratio(profit, revenue), markup: ratio(profit, cost),
    breakeven: minimumPrice(basis, 0, null), suggested, suggestedProfit, recommended,
    targetImpossible: basis !== null && data.targetMargin !== null && suggested === null,
    profitTargetImpossible: basis !== null && targetProfit !== null && suggestedProfit === null, negativePayments,
  };
}
