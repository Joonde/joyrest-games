import { describe, expect, it } from "vitest";
import { calculateFinance, financeComplete, newFinanceInput, profitState, repeatedSaleIds, type FinanceExpense, type FinancePerson, type FinanceSale } from "./finance";

const service = (id: string, agreed: number | null): FinanceSale => ({
  id, title: id, detail: "", includes: [], standard: null, agreed, source: null, minutes: null, quantity: 100, hourly: false, allowRepeat: false,
});

const person = (id: string, tariff: FinancePerson["tariff"], options: Partial<FinancePerson> = {}): FinancePerson => ({
  id, uid: null, name: id, role: "other", minutes: 120, tariff, base: { kind: "revenue" }, manualTariff: true, ...options,
});

const expense = (id: string, unit: number | null): FinanceExpense => ({ id, title: id, category: "", note: "", kind: "amount", quantity: 100, unit, basisPoints: null });

describe("внутренний финансовый калькулятор", () => {
  it("считает контрольный пример из ТЗ до копейки", () => {
    const data = { ...newFinanceInput(), sale: [service("пакет", 3_500_000), service("допы", 500_000)], people: [
      person("первый", { kind: "hour", kopecks: 400_000 }, { role: "host" }),
      person("второй", { kind: "hour", kopecks: 350_000 }, { role: "host" }),
      person("менеджер", { kind: "order", kopecks: 150_000 }, { role: "sales" }),
    ], expenses: [expense("транспорт", 200_000), expense("оборудование", 500_000)] };
    expect(calculateFinance(data)).toMatchObject({ revenue: 4_000_000, cost: 2_350_000, profit: 1_650_000, margin: 4_125, markup: 7_021,
      roles: { host: 1_500_000, sales: 150_000, other: 0 }, expensesTotal: 700_000, breakeven: 2_350_000 });
  });

  it("учитывает комиссию от выручки в цене безубыточности и целевой марже", () => {
    const data = { ...newFinanceInput(), sale: [service("пакет", 4_000_000)], expenses: [expense("расходы", 2_000_000)],
      people: [person("менеджер", { kind: "percent", basisPoints: 500 })], targetMargin: 2_500 };
    expect(calculateFinance(data)).toMatchObject({ people: { менеджер: 200_000 }, breakeven: 2_105_263, suggested: 2_857_143, targetImpossible: false });
    expect(calculateFinance({ ...data, agreedTotal: 2_105_263 }).profit).toBe(0);
    expect(calculateFinance({ ...data, agreedTotal: 2_105_262 }).profit).toBe(-1);
    expect(calculateFinance({ ...data, targetMargin: 9_500 })).toMatchObject({ suggested: null, targetImpossible: true });
  });

  it("различает общую скидку, согласованный итог и базы комиссии", () => {
    const a = service("a", 30_000);
    const b = service("b", 10_000);
    const data = { ...newFinanceInput(), sale: [a, b], discount: { kind: "percent" as const, value: 2500 }, people: [
      person("выручка", { kind: "percent", basisPoints: 500 }),
      person("строки", { kind: "mixed", kopecks: 1_000, basisPoints: 500 }, { base: { kind: "lines", ids: [a.id, b.id] } }),
      person("строка", { kind: "percent", basisPoints: 500 }, { base: { kind: "lines", ids: [b.id] } }),
      person("ввод", { kind: "percent", basisPoints: 1000 }, { base: { kind: "manual", amount: 1_000 } }),
    ] };
    expect(calculateFinance(data)).toMatchObject({ revenue: 30_000, discount: 10_000, people: { выручка: 1_500, строки: 3_000, строка: 500, ввод: 100 } });
    expect(calculateFinance({ ...data, agreedTotal: 10_000 })).toMatchObject({ revenue: 10_000, people: { выручка: 500, строки: 3_000 } });
    expect(calculateFinance({ ...data, discount: { kind: "amount", value: 400_000 } })).toMatchObject({ revenue: 0, margin: null, profit: -3_600, markup: -10_000 });
  });

  it("округляет почасовые строки и процентные комиссии, сохраняет ноль и неполный тариф", () => {
    const data = { ...newFinanceInput(), sale: [{ ...service("почасовая", 1), quantity: 100, minutes: 30, hourly: true }],
      expenses: [{ ...expense("банк", null), kind: "percent" as const, basisPoints: 10_000 }],
      people: [person("ноль", { kind: "event", kopecks: 0 }), person("пустой", null)] };
    expect(calculateFinance(data)).toMatchObject({ revenue: 1, people: { ноль: 0, пустой: null }, expenses: { банк: 1 }, cost: null, profit: null });
    expect(calculateFinance({ ...data, people: [] })).toMatchObject({ cost: 1, profit: 0, breakeven: 0 });
  });

  it("ожидает подтверждения повторной услуги в пакете и показывает неполную базу", () => {
    const a = { ...service("a", 500), includes: ["format:quiz", "addon:prize"] };
    const b = { ...service("b", 100), includes: ["addon:prize"] };
    const data = { ...newFinanceInput(), sale: [a, b], people: [person("p", { kind: "percent", basisPoints: 500 }, { base: { kind: "lines", ids: [b.id] } })] };
    expect(repeatedSaleIds(data.sale)).toEqual(["b"]);
    expect(calculateFinance(data)).toMatchObject({ revenue: null, sale: { b: null }, people: { p: null } });
    expect(calculateFinance({ ...data, sale: [a, { ...b, allowRepeat: true }] })).toMatchObject({ revenue: 600, people: { p: 5 } });
    expect(calculateFinance({ ...data, sale: [a] })).toMatchObject({ revenue: 500, people: { p: null } });
  });

  it("считает дробные часы, доплату, бонус и удержание с точностью до копейки", () => {
    const employee = person("ведущий", { kind: "hour", kopecks: 400_000 }, { minutes: 120, hours: 250,
      extraPay: { extra: 100_000, bonus: 200_000, correction: -50_000, note: "Репетиция и удержание" } });
    const data = { ...newFinanceInput(), title: "Расчёт", sale: [service("пакет", 4_000_000)], people: [employee] };
    expect(calculateFinance(data)).toMatchObject({ people: { ведущий: 1_250_000 }, profit: 2_750_000 });
    expect(calculateFinance({ ...data, people: [{ ...employee, hours: 101, extraPay: undefined }] })).toMatchObject({ people: { ведущий: 404_000 } });
    const invalid = { ...data, people: [{ ...employee, extraPay: { extra: 0, bonus: 0, correction: -1_000_001, note: "" } }] };
    const totals = calculateFinance(invalid);
    expect(totals).toMatchObject({ cost: null, profit: null, breakeven: null, negativePayments: ["ведущий"] });
    expect(financeComplete(invalid, totals)).toBe(false);
  });

  it("наценка и согласованный итог пересчитывают комиссию без повторной корректировки", () => {
    const data = { ...newFinanceInput(), sale: [service("пакет", 4_000_000)], people: [person("менеджер", { kind: "percent", basisPoints: 500 })],
      discount: { kind: "percent" as const, direction: "markup" as const, value: 1000 } };
    expect(calculateFinance(data)).toMatchObject({ adjustment: 400_000, automaticRevenue: 4_400_000, revenue: 4_400_000, people: { менеджер: 220_000 } });
    expect(calculateFinance({ ...data, agreedTotal: 4_500_000 })).toMatchObject({ automaticRevenue: 4_400_000, revenue: 4_500_000, people: { менеджер: 225_000 } });
    expect(calculateFinance({ ...data, discount: { kind: "amount", direction: "markup", value: 1 } })).toMatchObject({ adjustment: 1, revenue: 4_000_001 });
  });

  it("считает обратную цену по прибыли и марже, включая комиссии, и показывает состояния результата", () => {
    const data = { ...newFinanceInput(), title: "Обратный расчёт", sale: [service("пакет", 4_000_000)], expenses: [expense("расходы", 3_000_000)],
      targetProfit: 1_000_000, targetMargin: 4000 };
    const totals = calculateFinance(data);
    expect(totals).toMatchObject({ suggested: 5_000_000, suggestedProfit: 4_000_000, recommended: 5_000_000 });
    expect(profitState(totals, data.targetMargin)).toBe("warning");
    expect(profitState(totals, 2500)).toBe("profit");
    expect(profitState(calculateFinance({ ...data, agreedTotal: 3_000_000 }), null)).toBe("warning");
    expect(profitState(calculateFinance({ ...data, agreedTotal: 2_000_000 }), null)).toBe("loss");
    const commission = { ...data, people: [person("комиссия", { kind: "percent", basisPoints: 500 })] };
    expect(calculateFinance(commission)).toMatchObject({ suggestedProfit: 4_210_526, suggested: 5_454_545, recommended: 5_454_545 });
    expect(calculateFinance({ ...commission, targetMargin: 9500 })).toMatchObject({ targetImpossible: true, recommended: null });
  });

  it("находит точный минимум при нескольких округлённых комиссиях и одновременных целях", () => {
    const data = { ...newFinanceInput(), expenses: [expense("расходы", 1)],
      people: Array.from({ length: 4 }, (_, index) => person(`комиссия-${index}`, { kind: "percent", basisPoints: 1250 })),
      targetProfit: 3, targetMargin: 4000 };
    expect(calculateFinance(data)).toMatchObject({ breakeven: 1, suggestedProfit: 8, suggested: 2, recommended: 9 });
    expect(calculateFinance({ ...data, agreedTotal: 8 })).toMatchObject({ profit: 3, margin: 3750 });
    expect(calculateFinance({ ...data, agreedTotal: 9 })).toMatchObject({ profit: 4, margin: 4444 });
    const nearlyAllRevenue = { ...newFinanceInput(), expenses: [expense("расходы", 100_000)],
      people: [person("комиссия", { kind: "percent", basisPoints: 9999 })] };
    expect(calculateFinance(nearlyAllRevenue).breakeven).toBe(999_995_001);
    expect(calculateFinance({ ...newFinanceInput(), targetMargin: 4000 })).toMatchObject({ suggested: 1, recommended: 1 });
    expect(calculateFinance({ ...newFinanceInput(), targetMargin: 10_000 })).toMatchObject({ suggested: 1, recommended: 1, targetImpossible: false });
    const allRevenue = { ...newFinanceInput(), people: [person("комиссия", { kind: "percent", basisPoints: 10_000 })] };
    expect(calculateFinance({ ...allRevenue, targetMargin: 0, targetProfit: 0 })).toMatchObject({
      breakeven: 0, suggested: 1, suggestedProfit: 0, recommended: 1, targetImpossible: false, profitTargetImpossible: false,
    });
    expect(calculateFinance({ ...allRevenue, targetMargin: 1, targetProfit: 1 })).toMatchObject({
      breakeven: 0, suggested: null, suggestedProfit: null, recommended: null, targetImpossible: true, profitTargetImpossible: true,
    });
  });

  it("отличает незаполненное количество от явно указанного нуля", () => {
    const data = { ...newFinanceInput(), title: "Расчёт", agreedTotal: 1000, sale: [{ ...service("услуга", 100), quantity: null }],
      expenses: [{ ...expense("расход", 100), category: "Такси", quantity: null }] };
    const incomplete = calculateFinance(data);
    expect(incomplete).toMatchObject({ revenue: 1000, sale: { услуга: null }, expenses: { расход: null }, profit: null });
    expect(financeComplete(data, incomplete)).toBe(false);
    const withZero = { ...data, sale: data.sale.map((row) => ({ ...row, quantity: 0 })), expenses: data.expenses.map((row) => ({ ...row, quantity: 0 })) };
    expect(financeComplete(withZero, calculateFinance(withZero))).toBe(true);
  });
});
