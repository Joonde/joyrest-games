import { useId, useState } from "react";
import { TARIFF_KIND, tariffLabel, toHundredths, type Tariff } from "../../core/agencyStaff";
import { EXPENSE_CATEGORIES, FINANCE_MINUTES_LIMIT, FINANCE_QUANTITY_LIMIT, FINANCE_ROW_LIMIT, FINANCE_UNIT_LIMIT,
  NO_EXTRA_PAY,
  type FinanceCatalog, type FinanceExpense, type FinancePerson, type FinanceRole, type FinanceSale, type FinanceStaff,
  type Money, type PriceSelection, type PriceSourceKind } from "../../core/finance";
import { professionTitle } from "../../core/professions";
import { accessRoleTitle } from "../../core/accessRoles";
import { financeRepo } from "../../data";
import { Fold } from "../../components/Fold";

const rubles = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 2 });
const scaled = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const moneyText = (value: Money) => value === null ? "Не рассчитано" : rubles.format(value / 100);
export const percentText = (value: number | null) => value === null ? "Не рассчитано" : `${scaled.format(value / 100)}%`;
export const ROLE_LABEL = { host: "Ведущие", sales: "Менеджеры", other: "Другие специалисты" } as const;

export function DecimalField({ label, value, onChange, limit = FINANCE_UNIT_LIMIT, signed = false }: {
  label: string; value: number | null; onChange: (value: number | null) => void; limit?: number; signed?: boolean;
}) {
  const [entry, setEntry] = useState<string | null>(null);
  const shown = value === null ? "" : String(value / 100).replace(".", ",");
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input inputMode={signed ? "text" : "decimal"} value={entry ?? shown} onBlur={() => setEntry(null)} onFocus={() => setEntry(shown)} onChange={(event) => {
        const next = event.target.value.replace(/−/g, "-");
        if (!(signed ? /^[+-]?\d{0,10}(?:[.,]\d{0,2})?$/ : /^\d{0,10}(?:[.,]\d{0,2})?$/).test(next)) return;
        const parsed = toHundredths(next.replace(/^[+-]/, "").replace(/[.,]$/, ""));
        if (parsed !== null && parsed > limit) return;
        setEntry(next);
        onChange(parsed !== null && next.startsWith("-") ? -parsed : parsed);
      }} />
    </label>
  );
}

export function MinutesField({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  return <label className="field"><span className="field__label">{label}</span>
    <input type="number" min="0" max={FINANCE_MINUTES_LIMIT} step="1" value={value ?? ""} onChange={(event) => {
      const minutes = event.target.valueAsNumber;
      onChange(Number.isInteger(minutes) && minutes >= 0 && minutes <= FINANCE_MINUTES_LIMIT ? minutes : null);
    }} />
  </label>;
}

export function blankSale(): FinanceSale {
  return { id: crypto.randomUUID(), title: "", detail: "", source: null, standard: null, agreed: null, includes: [], minutes: null, quantity: 100, hourly: false, allowRepeat: false };
}

export function fromStaff(staff: FinanceStaff, minutes: number | null): FinancePerson {
  return { id: crypto.randomUUID(), uid: staff.uid, name: staff.name, role: staff.role, profession: staff.profession, accessRole: staff.accessRole,
    minutes, tariff: staff.tariff, base: { kind: "revenue" }, manualTariff: false };
}

export function blankPerson(minutes: number | null): FinancePerson {
  return { id: crypto.randomUUID(), uid: null, name: "", role: "other", minutes, tariff: null, base: { kind: "revenue" }, manualTariff: true };
}

export function blankExpense(): FinanceExpense {
  return { id: crypto.randomUUID(), title: "", category: "Прочие расходы", note: "", kind: "amount", quantity: 100, unit: null, basisPoints: null };
}

const PRICE_KINDS = { program: "Программа сайта", bundle: "Готовый пакет", addon: "Дополнительная услуга", extension: "Продление" } as const;

function products(catalog: FinanceCatalog, kind: PriceSourceKind) {
  if (kind === "program") return catalog.formats;
  if (kind === "bundle") return catalog.bundles;
  if (kind === "addon") return catalog.addons;
  return catalog.extensions.filter((option) => option.hours > 0);
}

export function QuoteEditor({ catalog, day, guests, onAdd, disabled }: {
  catalog: FinanceCatalog; day: string | null; guests: number | null; onAdd: (row: FinanceSale) => void; disabled: boolean;
}) {
  const [kind, setKind] = useState<PriceSourceKind>("program");
  const [id, setId] = useState(catalog.formats[0]?.id ?? "");
  const [tier, setTier] = useState<number | null>(null);
  const [guestOverride, setGuestOverride] = useState<number | null>();
  const [level, setLevel] = useState(catalog.levels[0]?.id ?? "standard");
  const [weekend, setWeekend] = useState(false);
  const [extras, setExtras] = useState<string[]>([]);
  const [addons, setAddons] = useState<string[]>([]);
  const [extension, setExtension] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const suggestedTier = guests === null ? 0 : catalog.tiers.findIndex((limit) => guests <= limit);
  const chosenTier = tier ?? (suggestedTier < 0 ? catalog.tiers.length : suggestedTier);
  const bundleLimit = kind === "bundle" ? catalog.bundles.find((bundle) => bundle.id === id)?.maxGuests : undefined;
  const bundleGuests = guestOverride === undefined ? guests : guestOverride;
  async function add() {
    if (!financeRepo || !id || busy || disabled) return;
    const source: PriceSelection = { kind, id, day, tier: chosenTier, ...(bundleLimit === undefined ? {} : { guests: bundleGuests }),
      level, weekend, extras: extras.filter((extra) => extra !== id), addons, extension };
    setBusy(true);
    setError("");
    try {
      const [quote] = await financeRepo.quotes([source]);
      if (!quote) throw new Error("quote");
      onAdd({ ...blankSale(), ...quote, source });
    } catch {
      setError("Цену сайта не удалось получить. Проверьте параметры или добавьте строку вручную.");
    } finally { setBusy(false); }
  }
  return <div className="stack stack--tight">
    <div className="finance-fields">
      <label className="field"><span className="field__label">Тип позиции с сайта</span>
        <select value={kind} onChange={(event) => {
          const next = event.target.value as PriceSourceKind;
          setKind(next);
          setId(products(catalog, next)[0]?.id ?? "");
          setGuestOverride(undefined);
        }}>{Object.entries(PRICE_KINDS).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select>
      </label>
      <label className="field"><span className="field__label">Позиция с сайта</span>
        <select value={id} onChange={(event) => { setId(event.target.value); setGuestOverride(undefined); }}>
          {products(catalog, kind).map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}
        </select>
      </label>
      {(kind === "program" || kind === "bundle") && <>
        {bundleLimit === undefined ? <label className="field"><span className="field__label">Гостей по тарифу сайта</span>
          <select value={chosenTier} onChange={(event) => setTier(Number(event.target.value))}>
            {catalog.tiers.map((count, index) => <option key={count} value={index}>До {count}</option>)}
            <option value={catalog.tiers.length}>Больше {catalog.tiers.at(-1)}</option>
          </select>
        </label> : <label className="field">
          <span className="field__label">Количество участников пакета</span>
          <input type="number" min="1" max="10000" step="1" value={bundleGuests ?? ""} onChange={(event) => {
            const count = event.target.valueAsNumber;
            setGuestOverride(Number.isInteger(count) && count >= 1 && count <= 10_000 ? count : null);
          }} />
          <span className="muted small">Фиксированная цена при числе участников до {bundleLimit}.</span>
        </label>}
        <label className="field"><span className="field__label">Формат ведущего</span>
          <select value={level} onChange={(event) => setLevel(event.target.value)}>{catalog.levels.map((value) => <option key={value.id} value={value.id}>{value.name}</option>)}</select>
        </label>
        {!day && <label className="choice"><input type="checkbox" checked={weekend} onChange={(event) => setWeekend(event.target.checked)} />Пятница, суббота или воскресенье</label>}
      </>}
    </div>
    {kind === "program" && <>
      <fieldset className="finance-options"><legend>Ещё форматы в тот же вечер</legend>
        <div className="row">{catalog.formats.filter((format) => format.id !== id && format.id !== "turnkey").map((format) => (
          <button key={format.id} type="button" className="pick-chip" aria-pressed={extras.includes(format.id)} onClick={() => setExtras((value) => value.includes(format.id) ? value.filter((extra) => extra !== format.id) : [...value, format.id])}>{format.name}</button>
        ))}</div>
        {extras.filter((extra) => extra !== id).length > catalog.maxExtras && <p className="muted small">Для такого количества форматов сайт рассчитывает цену индивидуально.</p>}
      </fieldset>
      <fieldset className="finance-options"><legend>Дополнения к программе</legend>
        <div className="row">{catalog.addons.map((addon) => (
          <button key={addon.id} type="button" className="pick-chip" aria-pressed={addons.includes(addon.id)} onClick={() => setAddons((value) => value.includes(addon.id) ? value.filter((extra) => extra !== addon.id) : [...value, addon.id])}>{addon.name}</button>
        ))}</div>
      </fieldset>
      <label className="field"><span className="field__label">Продление программы</span><select value={extension} onChange={(event) => setExtension(Number(event.target.value))}>
        {catalog.extensions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </>}
    <div><button type="button" className="btn btn--secondary" onClick={() => void add()} disabled={disabled || busy || !id}>Добавить по ценам сайта</button></div>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

export function SaleFields({ row, total, repeated, onChange, onRemove }: { row: FinanceSale; total: Money; repeated: boolean;
  onChange: (patch: Partial<FinanceSale>) => void; onRemove: () => void;
}) {
  return <div className="finance-line stack stack--tight">
    <div className="finance-fields">
      <label className="field"><span className="field__label">Название услуги</span><input value={row.title} maxLength={160} onChange={(event) => onChange({ title: event.target.value })} /></label>
      <DecimalField label="Количество услуг" value={row.quantity} limit={FINANCE_QUANTITY_LIMIT} onChange={(quantity) => onChange({ quantity })} />
      <DecimalField label="Согласованная цена единицы, ₽" value={row.agreed} onChange={(agreed) => onChange({ agreed })} />
      <MinutesField label="Длительность услуги, мин" value={row.minutes} onChange={(minutes) => onChange({ minutes })} />
      <label className="choice"><input type="checkbox" checked={row.hourly} onChange={(event) => onChange({ hourly: event.target.checked })} />Цена за час</label>
    </div>
    {row.source && <p className="muted small">Цена сайта {moneyText(row.standard)}{row.detail ? ` · ${row.detail}` : ""}</p>}
    {repeated && <label className="choice error"><input type="checkbox" checked={false} onChange={() => onChange({ allowRepeat: true })} />Подтвердить повтор уже включённой услуги</label>}
    {row.allowRepeat && <label className="choice"><input type="checkbox" checked onChange={() => onChange({ allowRepeat: false })} />Повтор услуги подтверждён</label>}
    <div className="finance-line__end"><strong>{moneyText(total)}</strong><button type="button" className="btn btn--quiet" onClick={onRemove} aria-label={`Убрать услугу ${row.title}`}>Убрать услугу</button></div>
  </div>;
}

function RateFields({ initial, onChange }: { initial: Tariff | null; onChange: (tariff: Tariff | null) => void }) {
  const [kind, setKind] = useState<Tariff["kind"] | "">(initial?.kind ?? "");
  const [amount, setAmount] = useState<number | null>(initial && "kopecks" in initial ? initial.kopecks : null);
  const [percent, setPercent] = useState<number | null>(initial && "basisPoints" in initial ? initial.basisPoints : null);
  function apply(next: typeof kind, kopecks: number | null, basisPoints: number | null) {
    if (next === "percent" && basisPoints !== null) onChange({ kind: next, basisPoints });
    else if (next === "mixed" && kopecks !== null && basisPoints !== null) onChange({ kind: next, kopecks, basisPoints });
    else if ((next === "hour" || next === "event" || next === "order") && kopecks !== null) onChange({ kind: next, kopecks });
    else onChange(null);
  }
  return <div className="finance-fields">
    <label className="field"><span className="field__label">Способ оплаты</span><select value={kind} onChange={(event) => {
      const next = event.target.value as typeof kind;
      setKind(next);
      apply(next, amount, percent);
    }}><option value="">Не указан</option>{Object.entries(TARIFF_KIND).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></label>
    {kind && kind !== "percent" && <DecimalField label="Ставка, ₽" value={amount} onChange={(value) => { setAmount(value); apply(kind, value, percent); }} />}
    {(kind === "percent" || kind === "mixed") && <DecimalField label="Комиссия, %" value={percent} limit={10_000} onChange={(value) => { setPercent(value); apply(kind, amount, value); }} />}
  </div>;
}

function staffLabel(person: FinanceStaff): string {
  const role = accessRoleTitle(person.accessRole);
  return `${person.name} · ${professionTitle(person.profession)}${role ? ` · ${role}` : ""}`;
}

function StaffOptions({ people }: { people: FinanceStaff[] }) {
  const byProfession = new Map<string, FinanceStaff[]>();
  for (const person of people) {
    const members = byProfession.get(person.profession);
    if (members) members.push(person);
    else byProfession.set(person.profession, [person]);
  }
  return [...byProfession.entries()].sort(([a], [b]) => professionTitle(a).localeCompare(professionTitle(b), "ru")).map(([id, members]) => (
    <optgroup key={id} label={professionTitle(id)}>{members.map((person) => <option key={person.uid} value={person.uid}>{staffLabel(person)}</option>)}</optgroup>
  ));
}

export function PeoplePicker({ people, onAdd, onExternal, count }: {
  people: FinanceStaff[]; onAdd: (person: FinanceStaff) => void; onExternal: () => void; count: number;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const filtered = people.filter((person) => staffLabel(person).toLocaleLowerCase("ru-RU").includes(search.trim().toLocaleLowerCase("ru-RU")));
  const picked = filtered.find((person) => person.uid === selected);
  const disabled = count >= FINANCE_ROW_LIMIT;
  return <div className="stack stack--tight">
    <div className="finance-fields">
      <label className="field"><span className="field__label">Имя, должность или роль</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label className="field"><span className="field__label">Участник команды</span><select value={picked?.uid ?? ""} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Выберите сотрудника</option>
        <StaffOptions people={filtered} />
      </select></label>
    </div>
    <div className="row">
      <button type="button" className="btn btn--secondary" disabled={disabled || !picked} onClick={() => picked && onAdd(picked)}>Добавить сотрудника</button>
      <button type="button" className="btn btn--quiet" disabled={disabled} onClick={onExternal}>Добавить внешнего специалиста</button>
    </div>
  </div>;
}

export function PersonFields({ row, lines, total, people, invalidPayment, onChange, onRemove, onReplace, onRestore }: { row: FinancePerson; lines: FinanceSale[]; total: Money;
  people: FinanceStaff[]; invalidPayment: boolean; onChange: (patch: Partial<FinancePerson>) => void; onRemove: () => void;
  onReplace: (staff: FinanceStaff) => void; onRestore: (staff: FinanceStaff) => void;
}) {
  const commission = row.tariff?.kind === "percent" || row.tariff?.kind === "mixed";
  const staff = people.find((person) => person.uid === row.uid);
  const [replacement, setReplacement] = useState("");
  const selected = people.find((person) => person.uid === replacement && person.uid !== row.uid);
  const hours = row.hours === undefined ? row.minutes === null ? null : Math.round(row.minutes * 100 / 60) : row.hours;
  const extra = row.extraPay ?? NO_EXTRA_PAY;
  return <div className="finance-line stack stack--tight">
    <div className="finance-fields">
      {row.uid ? <div><strong>{row.name}</strong>{(row.profession || staff) && <div className="muted small">{professionTitle(row.profession ?? staff?.profession)}</div>}</div> : <label className="field"><span className="field__label">Имя специалиста</span><input value={row.name} maxLength={120} onChange={(event) => onChange({ name: event.target.value })} /></label>}
      <label className="field"><span className="field__label">Группа расходов</span><select value={row.role} onChange={(event) => onChange({ role: event.target.value as FinanceRole })}>
        {Object.entries(ROLE_LABEL).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
      </select></label>
      <DecimalField label="Рабочее время, ч" value={hours} limit={FINANCE_MINUTES_LIMIT * 100 / 60} onChange={(value) => onChange({ minutes: null, hours: value })} />
    </div>
    {row.hours === undefined && row.minutes !== null && row.minutes % 3 !== 0 && <p className="muted small">В сохранённой строке {row.minutes} мин. При редактировании время задаётся в сотых долях часа.</p>}
    <p className={row.tariff ? "muted small" : "error small"}>{row.tariff ? tariffLabel(row.tariff) : "Тариф не установлен. Укажите оплату для этого расчёта."}</p>
    {row.manualTariff ? <RateFields initial={row.tariff} onChange={(tariff) => onChange({ tariff })} /> : <div>
      <button type="button" className="btn btn--quiet" onClick={() => onChange({ manualTariff: true })}>Изменить оплату в расчёте</button></div>}
    {row.manualTariff && staff && <div><button type="button" className="btn btn--quiet" onClick={() => onRestore(staff)}>Вернуть тариф из команды</button></div>}
    {commission && <>
      <label className="field"><span className="field__label">База комиссии</span><select value={row.base.kind} onChange={(event) => {
        const kind = event.target.value;
        onChange({ base: kind === "lines" ? { kind, ids: [] } : kind === "manual" ? { kind, amount: null } : { kind: "revenue" } });
      }}><option value="revenue">Выручка после скидки</option><option value="lines">Выбранные услуги</option><option value="manual">Сумма вручную</option></select></label>
      {row.base.kind === "manual" && <DecimalField label="Сумма для начисления комиссии, ₽" value={row.base.amount} onChange={(amount) => onChange({ base: { kind: "manual", amount } })} />}
      {row.base.kind === "lines" && <fieldset className="finance-options"><legend>Услуги для комиссии до общей скидки</legend>
        {row.base.ids.some((id) => !lines.some((line) => line.id === id)) && <p className="error small">Часть выбранных услуг удалена. Проверьте базу комиссии.</p>}
        {lines.length === 0 && <p className="muted small">Добавьте услуги в доходы.</p>}
        {lines.map((line) => <label className="choice" key={line.id}>
          <input type="checkbox" checked={row.base.kind === "lines" && row.base.ids.includes(line.id)} onChange={(event) => {
            if (row.base.kind !== "lines") return;
            const existing = row.base.ids.filter((id) => lines.some((item) => item.id === id));
            const ids = event.target.checked ? [...existing, line.id] : existing.filter((id) => id !== line.id);
            onChange({ base: { kind: "lines", ids } });
          }} />{line.title || "Услуга"}
        </label>)}
      </fieldset>}
    </>}
    <Fold title="Доплаты и комментарий" value={extra.extra || extra.bonus || extra.correction || extra.note ? "Заполнено" : undefined}>
      <div className="finance-fields">
        <DecimalField label="Доплата, ₽" value={extra.extra} onChange={(value) => onChange({ extraPay: { ...extra, extra: value ?? 0 } })} />
        <DecimalField label="Бонус, ₽" value={extra.bonus} onChange={(value) => onChange({ extraPay: { ...extra, bonus: value ?? 0 } })} />
        <DecimalField label="Корректировка, ₽ (+/−)" signed value={extra.correction} onChange={(value) => onChange({ extraPay: { ...extra, correction: value ?? 0 } })} />
      </div>
      <label className="field"><span className="field__label">Комментарий к оплате</span><textarea rows={2} maxLength={500} value={extra.note}
        onChange={(event) => onChange({ extraPay: { ...extra, note: event.target.value } })} /></label>
    </Fold>
    {invalidPayment && <p className="error small" role="status">Удержание превышает вознаграждение. Скорректируйте сумму, чтобы завершить расчёт.</p>}
    {people.some((person) => person.uid !== row.uid) && <Fold title="Заменить сотрудника">
      <label className="field"><span className="field__label">Новый сотрудник</span><select value={replacement} onChange={(event) => setReplacement(event.target.value)}>
        <option value="">Выберите сотрудника</option><StaffOptions people={people.filter((person) => person.uid !== row.uid)} />
      </select></label>
      <p className="muted small">Рабочее время сохранится. Подставится тариф нового сотрудника, доплаты можно задать заново.</p>
      <button type="button" className="btn btn--secondary" disabled={!selected} onClick={() => {
        if (selected) { onReplace(selected); setReplacement(""); }
      }}>Заменить в расчёте</button>
    </Fold>}
    <div className="finance-line__end"><strong>{moneyText(total)}</strong><button type="button" className="btn btn--quiet" aria-label={`Убрать специалиста ${row.name}`} onClick={onRemove}>Убрать специалиста</button></div>
  </div>;
}

export function ExpenseFields({ row, total, onChange, onRemove }: { row: FinanceExpense; total: Money;
  onChange: (patch: Partial<FinanceExpense>) => void; onRemove: () => void;
}) {
  const categories = useId();
  return <div className="finance-line stack stack--tight">
    <div className="finance-fields">
      <label className="field"><span className="field__label">Название расхода</span><input maxLength={120} value={row.title} onChange={(event) => onChange({ title: event.target.value })} /></label>
      <label className="field"><span className="field__label">Категория расхода</span><input maxLength={100} list={categories} value={row.category} onChange={(event) => onChange({ category: event.target.value })} /></label>
      <datalist id={categories}>{EXPENSE_CATEGORIES.map((category) => <option key={category} value={category} />)}</datalist>
      <label className="choice"><input type="checkbox" checked={row.kind === "percent"} onChange={(event) => onChange({ kind: event.target.checked ? "percent" : "amount" })} />Процент от выручки</label>
      {row.kind === "percent" ? <DecimalField label="Расход, %" value={row.basisPoints} limit={10_000} onChange={(basisPoints) => onChange({ basisPoints })} /> : <>
        <DecimalField label="Количество" value={row.quantity} limit={FINANCE_QUANTITY_LIMIT} onChange={(quantity) => onChange({ quantity })} />
        <DecimalField label="Цена единицы, ₽" value={row.unit} onChange={(unit) => onChange({ unit })} />
      </>}
    </div>
    <label className="field"><span className="field__label">Комментарий о расходе</span><input maxLength={500} value={row.note} onChange={(event) => onChange({ note: event.target.value })} /></label>
    <div className="finance-line__end"><strong>{moneyText(total)}</strong><button type="button" className="btn btn--quiet" aria-label={`Убрать расход ${row.title}`} onClick={onRemove}>Убрать расход</button></div>
  </div>;
}
