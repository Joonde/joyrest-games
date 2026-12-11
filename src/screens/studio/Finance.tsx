import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { ConfirmDialog, useConfirm } from "../../components/ConfirmDialog";
import { Fold } from "../../components/Fold";
import { HostGate } from "../../components/HostGate";
import { ListSkeleton, StudioSkeleton } from "../../components/Skeleton";
import { LoadFailedInline } from "../../components/Status";
import { TopBar } from "../../components/TopBar";
import { FINANCE_ROW_LIMIT, calculateFinance, financeComplete, newFinanceInput, profitState, repeatedSaleIds,
  type FinanceDraft, type FinanceInput, type FinanceStaff, type FinanceStatus, type FinanceTotals, type ProfitState } from "../../core/finance";
import { programLines } from "../../core/eventProgram";
import { errorCodeOf, financeRepo, permissions, useLoad, type FinanceRepository, type UserProfile } from "../../data";
import { blankExpense, blankPerson, blankSale, DecimalField, ExpenseFields, fromStaff, MinutesField, moneyText,
  PeoplePicker, percentText, PersonFields, QuoteEditor, SaleFields } from "./financeFields";
import { studioActions } from "./Studio";
import "./finance.css";

type Context = Awaited<ReturnType<FinanceRepository["context"]>>;
interface Opened { key: string; context: Context; saved: FinanceDraft | null; input: FinanceInput }

async function seedFromEvent(repo: FinanceRepository, id: string): Promise<FinanceInput> {
  const event = await repo.event(id);
  const source = event.selection;
  const quote = source ? (await repo.quotes([source]))[0] : null;
  const sale = quote ? [{ ...blankSale(), ...quote, source, minutes: event.minutes }]
    : event.price !== null ? [{ ...blankSale(), title: "Согласованная стоимость мероприятия", minutes: event.minutes, agreed: event.price }] : [];
  return {
    ...newFinanceInput(), eventId: event.id, title: event.title, day: event.day, guests: event.guests, minutes: event.minutes, program: event.program,
    sale, agreedTotal: event.price, people: [fromStaff(event.person, event.minutes)],
  };
}

export function Finance() {
  return <HostGate skeleton={<StudioSkeleton />}>{(_user, profile) => <FinancePage profile={profile} />}</HostGate>;
}

function FinancePage({ profile }: { profile: UserProfile }) {
  const [params, setParams] = useSearchParams();
  const currentDraft = params.get("draft");
  const currentEvent = params.get("event");
  const key = currentDraft ? `draft:${currentDraft}` : currentEvent ? `event:${currentEvent}` : "new";
  const repo = permissions.canManageHosts(profile) ? financeRepo : null;
  const [opened, retry] = useLoad<Opened | null>(async () => {
    if (!repo) return null;
    const [context, saved, input] = await Promise.all([
      repo.context(), currentDraft ? repo.get(currentDraft) : Promise.resolve(null),
      !currentDraft && currentEvent ? seedFromEvent(repo, currentEvent) : Promise.resolve(newFinanceInput()),
    ]);
    return { key, context, saved, input: saved?.data ?? input };
  }, [repo, currentDraft, currentEvent]);

  return <main className="page page--wide">
    <TopBar title="Финансовый калькулятор" actions={[{ label: "В студию", to: "/studio" }, ...studioActions(profile).filter((action) => !("to" in action && action.to === "/studio/finance"))]} />
    {!repo ? <p className="muted">Финансовый калькулятор доступен администратору агентства.</p> : opened.status === "loading" ? <ListSkeleton />
      : opened.status === "error" ? <><LoadFailedInline onRetry={retry} /><button type="button" className="btn btn--secondary" onClick={() => setParams({})}>Открыть новый расчёт</button></>
      : opened.data?.key === key ? <FinanceWorkspace key={key} repo={repo} opened={opened.data}
        onNavigate={(id, replace) => setParams(id ? { draft: id } : {}, { replace })} /> : <ListSkeleton />}
  </main>;
}

function changeRow<T extends { id: string }>(rows: T[], id: string, patch: Partial<T>): T[] {
  return rows.map((row) => row.id === id ? { ...row, ...patch } : row);
}

function showError(error: unknown): string {
  const code = errorCodeOf(error);
  if (code === "conflict") return "Расчёт уже изменён в другом окне. Откройте свежую версию или сохраните свою копию.";
  if (code === "event-not-found") return "Связанное мероприятие удалено. Снимите привязку и сохраните расчёт ещё раз.";
  if (code === "finance-incomplete") return "Для готового расчёта заполните цены, вознаграждения и расходы. Промежуточный вариант можно сохранить как черновик.";
  if (code === "permission-denied" || code === "unauthenticated") return "Доступ к финансовому калькулятору закрыт.";
  return "Операция не выполнена. Проверьте данные и соединение.";
}

function FinanceWorkspace({ repo, opened, onNavigate }: { repo: FinanceRepository; opened: Opened;
  onNavigate: (id: string | null, replace: boolean) => void;
}) {
  const [id] = useState(() => opened.saved?.id ?? crypto.randomUUID());
  const [stored, setStored] = useState(opened.saved);
  const [data, setData] = useState(opened.input);
  const [context, setContext] = useState(opened.context);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [failure, setFailure] = useState("");
  const [closed, setClosed] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [remove, setRemove] = useState(false);
  const [dialog, confirm] = useConfirm();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);
  const [drafts, reloadDrafts] = useLoad(() => repo.list(filter, page * 50), [repo, filter, page]);
  const [term, setTerm] = useState("");
  const [eventFilter, setEventFilter] = useState("");
  const [events, reloadEvents] = useLoad(() => repo.events(eventFilter), [repo, eventFilter]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const revision = stored?.revision ?? 0;
  const totals = useMemo(() => calculateFinance(data), [data]);
  const repeated = new Set(repeatedSaleIds(data.sale));
  const shownTotals = (dirty ? null : stored?.totals) ?? totals;
  const tone = profitState(shownTotals, data.targetMargin);
  const canSave = Boolean(data.title.trim()) && !repeated.size && !busy;
  const complete = financeComplete(data, totals);

  function change(update: (value: FinanceInput) => FinanceInput) {
    setData(update);
    setDirty(true);
    setFeedback("");
    setFailure("");
  }

  function openDraft(nextId: string | null, replace = false) {
    const nextKey = nextId ? `draft:${nextId}` : "new";
    if (opened.key === nextKey) return;
    setSwitching(true);
    onNavigate(nextId, replace);
  }

  function editFields(patch: Partial<FinanceInput>) {
    change((current) => ({ ...current, ...patch }));
  }

  function guard(title: string, run: () => void) {
    if (!dirty) run();
    else confirm({ title, text: "В открытом расчёте есть несохранённые изменения.", confirmLabel: "Продолжить", run });
  }

  function fail(error: unknown) {
    const code = errorCodeOf(error);
    if (code === "permission-denied" || code === "unauthenticated") setClosed(true);
    setFailure(showError(error));
  }

  async function save(status: FinanceStatus, copy = false) {
    if (!canSave || (status === "ready" && !complete)) return;
    setBusy(true);
    setFailure("");
    setFeedback("");
    try {
      const target = copy ? crypto.randomUUID() : id;
      const input = copy ? { ...data, title: `${data.title.trim().slice(0, 150)} (копия)` } : data;
      const saved = await repo.save(target, copy ? 0 : revision, input, status);
      setStored(saved);
      setData(saved.data);
      setDirty(false);
      setFeedback(copy ? "Копия сохранена." : status === "ready" ? "Расчёт сохранён." : "Черновик сохранён.");
      reloadDrafts();
      openDraft(saved.id, true);
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  async function deleteDraft() {
    if (revision === 0 || busy) return;
    setBusy(true);
    try {
      await repo.remove(id, revision);
      setDirty(false);
      setRemove(false);
      openDraft(null);
    } catch (error) {
      setRemove(false);
      fail(error);
    } finally { setBusy(false); }
  }

  async function refreshPrices() {
    setBusy(true);
    setFailure("");
    try {
      const sources = data.sale.flatMap((row) => row.source ? [{ id: row.id, selection: { ...row.source, day: data.day } }] : []);
      const [fresh, quotes] = await Promise.all([repo.context(), sources.length ? repo.quotes(sources.map((source) => source.selection)) : Promise.resolve([])]);
      setContext(fresh);
      const byId = new Map(sources.map((source, index) => [source.id, { quote: quotes[index], selection: source.selection }]));
      const staff = new Map(fresh.people.map((person) => [person.uid, person]));
      change((current) => ({ ...current,
        sale: current.sale.map((row) => {
          const next = byId.get(row.id);
          return next?.quote ? { ...row, source: next.selection, standard: next.quote.standard, detail: next.quote.detail, includes: next.quote.includes } : row;
        }),
        people: current.people.map((row) => row.uid && !row.manualTariff && staff.has(row.uid) ? { ...row, tariff: staff.get(row.uid)?.tariff ?? null } : row),
      }));
      setFeedback(quotes.some((quote) => !quote) ? "Цены обновлены. Для недоступных позиций сохранены прежние цены." : "Справочные цены и тарифы обновлены в черновике.");
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  async function importEvent(eventId: string) {
    setBusy(true);
    setFailure("");
    try {
      const incoming = await seedFromEvent(repo, eventId);
      change((current) => ({ ...current, title: current.title || incoming.title, eventId,
        day: incoming.day, minutes: incoming.minutes, guests: incoming.guests, program: incoming.program,
        agreedTotal: incoming.agreedTotal, sale: current.sale.length ? current.sale : incoming.sale,
        people: current.people.length ? current.people : incoming.people,
      }));
      setFeedback("Данные мероприятия добавлены в расчёт.");
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  async function withActiveStaff(uid: string, update: (current: FinanceInput, person: FinanceStaff) => FinanceInput) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      const fresh = await repo.context();
      setContext(fresh);
      const person = fresh.people.find((item) => item.uid === uid);
      if (person) change((current) => update(current, person));
      else setFailure("Сотрудник больше не входит в активную команду. Выберите другого участника.");
    } catch (error) { fail(error); }
    finally { setBusy(false); }
  }

  function searchDrafts(event: FormEvent) {
    event.preventDefault();
    setFilter(search.trim());
    setPage(0);
  }

  function removeSaleLine(id: string) {
    const removeLine = () => change((current) => ({ ...current,
      sale: current.sale.filter((line) => line.id !== id),
      people: current.people.map((row) => row.base.kind === "lines" && row.base.ids.includes(id)
        ? { ...row, base: { kind: "lines", ids: row.base.ids.filter((lineId) => lineId !== id) } } : row),
    }));
    if (data.people.some((row) => row.base.kind === "lines" && row.base.ids.includes(id))) {
      confirm({ title: "Убрать услугу из базы комиссии?", text: "Комиссия пересчитается по оставшимся услугам. Если услуг больше нет, заполните базу комиссии заново.",
        confirmLabel: "Убрать услугу", run: removeLine });
    } else removeLine();
  }

  if (switching) return <ListSkeleton />;
  if (closed) return <p className="error" role="alert">Доступ к финансовому калькулятору закрыт.</p>;
  return <>
    <nav className="finance-nav" aria-label="Разделы расчёта">
      <a href="#finance-details">Расчёт</a><a href="#finance-revenue">Пакеты и услуги</a><a href="#finance-team">Команда</a>
      <a href="#finance-staff">Вознаграждения</a><a href="#finance-expenses">Расходы</a><a href="#finance-adjustments">Корректировки</a><a href="#finance-totals">Итоги</a>
    </nav>
    <Fold className="card finance-history" title="Сохранённые расчёты">
      <form className="row" onSubmit={searchDrafts}>
        <label className="field"><span className="field__label">Название расчёта</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} maxLength={100} /></label>
        <button type="submit" className="btn btn--secondary">Найти расчёт</button>
      </form>
      {drafts.status === "loading" && <p className="muted small" role="status">Загрузка расчётов…</p>}
      {drafts.status === "error" && <LoadFailedInline onRetry={reloadDrafts} />}
      {drafts.status === "ready" && <>
        {drafts.data.drafts.length === 0 ? <p className="muted">Расчётов пока нет.</p> : <ul className="finance-list">{drafts.data.drafts.map((draft) => <li key={draft.id}>
          <button type="button" className="btn btn--quiet" disabled={draft.id === id || busy} onClick={() => guard("Открыть другой расчёт?", () => openDraft(draft.id))}>{draft.title}</button>
          <span className="muted small">{draft.status === "ready" ? "Готов" : "Черновик"} · <time dateTime={new Date(draft.updatedAt).toISOString()}>{new Date(draft.updatedAt).toLocaleDateString("ru-RU")}</time></span>
        </li>)}</ul>}
        <div className="row">
          {page > 0 && <button type="button" className="btn btn--quiet" onClick={() => setPage(page - 1)}>Предыдущие</button>}
          {drafts.data.more && <button type="button" className="btn btn--quiet" onClick={() => setPage(page + 1)}>Следующие</button>}
        </div>
      </>}
    </Fold>
    <fieldset className="finance-workspace" disabled={busy}>
      <div className="stack">
        <section className="card stack" aria-labelledby="finance-details">
          <div className="finance-section-head"><h2 id="finance-details">Расчёт</h2>
            <span className="finance-state">{dirty ? "Есть изменения" : stored?.status === "ready" ? "Готов" : "Черновик"}</span>
          </div>
          <div className="finance-fields">
            <label className="field"><span className="field__label">Название</span><input maxLength={160} value={data.title} onChange={(event) => editFields({ title: event.target.value })} /></label>
            <label className="field"><span className="field__label">Дата мероприятия</span><input type="date" value={data.day ?? ""} onChange={(event) => editFields({ day: event.target.value || null })} /></label>
            <MinutesField label="Длительность мероприятия, мин" value={data.minutes} onChange={(minutes) => change((current) => ({ ...current, minutes }))} />
            <label className="field"><span className="field__label">Количество гостей</span><input type="number" min="0" max="10000" step="1" value={data.guests ?? ""} onChange={(event) => {
              const value = event.target.valueAsNumber;
              change((current) => ({ ...current, guests: Number.isInteger(value) && value >= 0 && value <= 10_000 ? value : null }));
            }} /></label>
          </div>
          <Fold title="Связать с мероприятием" value={data.eventId ? "Связано" : undefined}>
            <form className="row" onSubmit={(event) => { event.preventDefault(); setEventFilter(term.trim()); }}>
              <label className="field"><span className="field__label">Название или дата мероприятия</span><input type="search" maxLength={100} value={term} onChange={(event) => setTerm(event.target.value)} /></label>
              <button type="submit" className="btn btn--secondary">Найти мероприятие</button>
            </form>
            {events.status === "error" && <LoadFailedInline onRetry={reloadEvents} />}
            {events.status === "ready" && <label className="field"><span className="field__label">Связанное мероприятие</span>
              <select value={data.eventId ?? ""} onChange={(event) => editFields({ eventId: event.target.value || null })}>
                <option value="">Самостоятельный расчёт</option>
                {data.eventId && !events.data.some((item) => item.id === data.eventId) && <option value={data.eventId}>Выбранное мероприятие</option>}
                {events.data.map((item) => <option key={item.id} value={item.id}>{item.day} · {item.title || "Мероприятие"}{item.cancelled ? " (отменено)" : ""}</option>)}
              </select>
            </label>}
            {data.eventId && <button type="button" className="btn btn--secondary" onClick={() => {
              const eventId = data.eventId;
              if (!eventId) return;
              confirm({ title: "Подтянуть данные мероприятия?", text: "Дата, длительность, программа и согласованная стоимость обновятся в этом расчёте.", confirmLabel: "Подтянуть", run: () => importEvent(eventId) });
            }}>Подтянуть данные мероприятия</button>}
          </Fold>
          <Fold title="Комментарий к расчёту" value={data.note ? "Заполнен" : undefined}>
            <label className="field"><span className="field__label">Внутренний комментарий</span><textarea rows={2} maxLength={1000} value={data.note ?? ""}
              onChange={(event) => editFields({ note: event.target.value })} /></label>
          </Fold>
          {programLines(data.program).map((line) => <p className="muted small" key={line}>{line}</p>)}
          {stored && <p className="muted small">{stored.createdAt !== null ? `Создан ${new Date(stored.createdAt).toLocaleDateString("ru-RU")} · ` : ""}
            Изменён {new Date(stored.updatedAt).toLocaleDateString("ru-RU")}</p>}
        </section>
        <section className="card stack" aria-labelledby="finance-revenue">
          <h2 id="finance-revenue">Пакеты и услуги</h2>
          <Fold title="Добавить из калькулятора сайта"><QuoteEditor catalog={context.catalog} day={data.day} guests={data.guests}
            disabled={data.sale.length >= FINANCE_ROW_LIMIT} onAdd={(row) => change((current) => ({ ...current, sale: [...current.sale, row].slice(0, FINANCE_ROW_LIMIT) }))} /></Fold>
          {data.sale.map((row) => <SaleFields key={row.id} row={row} repeated={repeated.has(row.id)} total={totals.sale[row.id] ?? null}
            onChange={(patch) => change((current) => ({ ...current, sale: changeRow(current.sale, row.id, patch) }))}
            onRemove={() => removeSaleLine(row.id)} />)}
          <div><button type="button" className="btn btn--secondary" disabled={data.sale.length >= FINANCE_ROW_LIMIT} onClick={() => change((current) => ({ ...current, sale: [...current.sale, blankSale()] }))}>Добавить услугу вручную</button></div>
        </section>
        <section className="card stack" aria-labelledby="finance-team">
          <div className="finance-section-head"><h2 id="finance-team">Состав команды</h2><span className="muted small">{data.people.length} в расчёте</span></div>
          <PeoplePicker people={context.people} count={data.people.length}
            onAdd={(person) => void withActiveStaff(person.uid, (current, active) => ({
              ...current, people: [...current.people, fromStaff(active, current.minutes)],
            }))}
            onExternal={() => change((current) => ({ ...current, people: [...current.people, blankPerson(current.minutes)] }))} />
        </section>
        <section className="card stack" aria-labelledby="finance-staff">
          <h2 id="finance-staff">Вознаграждения сотрудников</h2>
          {data.people.length === 0 && <p className="muted">Добавьте людей в составе команды, чтобы рассчитать оплату.</p>}
          {data.people.map((row) => <PersonFields key={row.id} row={row} lines={data.sale} total={totals.people[row.id] ?? null}
            people={context.people} invalidPayment={totals.negativePayments.includes(row.id)}
            onChange={(patch) => change((current) => ({ ...current, people: changeRow(current.people, row.id, patch) }))}
            onReplace={(person) => void withActiveStaff(person.uid, (current, active) => ({ ...current, people: changeRow(current.people, row.id, {
              ...fromStaff(active, row.minutes), id: row.id, hours: row.hours, extraPay: undefined,
            }) }))}
            onRestore={(person) => void withActiveStaff(person.uid, (current, active) => ({
              ...current, people: changeRow(current.people, row.id, { tariff: active.tariff, manualTariff: false }),
            }))}
            onRemove={() => change((current) => ({ ...current, people: current.people.filter((person) => person.id !== row.id) }))} />)}
        </section>
        <section className="card stack" aria-labelledby="finance-expenses">
          <h2 id="finance-expenses">Дополнительные расходы</h2>
          {data.expenses.map((row) => <ExpenseFields key={row.id} row={row} total={totals.expenses[row.id] ?? null}
            onChange={(patch) => change((current) => ({ ...current, expenses: changeRow(current.expenses, row.id, patch) }))}
            onRemove={() => change((current) => ({ ...current, expenses: current.expenses.filter((item) => item.id !== row.id) }))} />)}
          <div><button type="button" className="btn btn--secondary" disabled={data.expenses.length >= FINANCE_ROW_LIMIT} onClick={() => change((current) => ({ ...current, expenses: [...current.expenses, blankExpense()] }))}>Добавить расход</button></div>
        </section>
        <section className="card stack" aria-labelledby="finance-adjustments">
          <h2 id="finance-adjustments">Скидки и корректировки</h2>
          <div className="finance-fields">
            <label className="field"><span className="field__label">Корректировка цены</span>
              <select value={data.discount ? `${data.discount.direction ?? "discount"}:${data.discount.kind}` : ""} onChange={(event) => {
                const [direction, kind] = event.target.value.split(":");
                const discount: FinanceInput["discount"] = (direction === "markup" || direction === "discount") && (kind === "amount" || kind === "percent") ? { direction, kind, value: 0 } : null;
                change((current) => ({ ...current, discount }));
              }}>
                <option value="">Без корректировки</option><option value="discount:amount">Скидка в рублях</option><option value="discount:percent">Скидка в процентах</option>
                <option value="markup:amount">Наценка в рублях</option><option value="markup:percent">Наценка в процентах</option>
              </select>
            </label>
            {data.discount && <DecimalField label={`${data.discount.direction === "markup" ? "Наценка" : "Скидка"}, ${data.discount.kind === "amount" ? "₽" : "%"}`} value={data.discount.value}
              limit={data.discount.kind === "percent" ? 10_000 : undefined} onChange={(value) => change((current) => ({ ...current, discount: current.discount && { ...current.discount, value: value ?? 0 } }))} />}
            <DecimalField label="Согласованный итог, ₽" value={data.agreedTotal} onChange={(agreedTotal) => change((current) => ({ ...current, agreedTotal }))} />
          </div>
          {data.agreedTotal !== null && <p className="muted small">Согласованный итог используется как окончательная цена. Корректировка на него повторно не применяется.</p>}
        </section>
      </div>
      <aside className="card stack finance-totals" data-profit={tone} aria-labelledby="finance-totals">
        <h2 id="finance-totals">Экономика мероприятия</h2>
        <TotalsGroup totals={shownTotals} tone={tone} />
        <Fold title="Обратный расчёт" value={moneyText(shownTotals.recommended)}>
          <div className="finance-fields">
            <DecimalField label="Желаемая прибыль, ₽" value={data.targetProfit ?? null} onChange={(targetProfit) => change((current) => ({ ...current, targetProfit }))} />
            <DecimalField label="Целевая маржинальность, %" value={data.targetMargin} limit={10_000} onChange={(targetMargin) => change((current) => ({ ...current, targetMargin }))} />
          </div>
          <dl className="finance-goals">
            {data.targetProfit != null && <div><dt>Цена для целевой прибыли</dt><dd>{moneyText(shownTotals.suggestedProfit)}</dd></div>}
            {data.targetMargin != null && <div><dt>Цена для целевой маржи</dt><dd>{moneyText(shownTotals.suggested)}</dd></div>}
            <div className="finance-goals__sum"><dt>Рекомендуемая цена</dt><dd>{moneyText(shownTotals.recommended)}</dd></div>
          </dl>
          {totals.targetImpossible && <p className="error small" role="status">Целевая маржинальность недостижима при текущих процентных расходах.</p>}
          {totals.profitTargetImpossible && <p className="error small" role="status">Цена для целевой прибыли не рассчитана при таких процентных расходах.</p>}
        </Fold>
        {repeated.size > 0 && <p className="error small" role="status">Подтвердите повторяющиеся услуги перед сохранением.</p>}
        {!complete && <p className="muted small" role="status">Промежуточный расчёт. Для готового расчёта заполните название и обязательные суммы.</p>}
        {tone === "loss" && <p className="error small" role="status">Внимание! При текущей стоимости и составе расходов мероприятие является убыточным.</p>}
        {tone === "warning" && <p className="finance-warning small" role="status">{shownTotals.profit === 0 ? "Прибыль равна нулю." : "Маржинальность ниже цели."}</p>}
        {failure && <p className="error small" role="alert">{failure}</p>}
        {feedback && <p className="small" role="status">{feedback}</p>}
        <div className="stack stack--tight">
          <button type="button" className="btn" disabled={!canSave || !complete} onClick={() => void save("ready")}>Сохранить расчёт</button>
          <button type="button" className="btn btn--secondary" disabled={!canSave} onClick={() => void save("draft")}>Сохранить черновик</button>
          <button type="button" className="btn btn--secondary" onClick={() => confirm({ title: "Обновить по актуальным тарифам?",
            text: "Справочные цены и ставки обновятся в открытом расчёте. Ручные цены и ставки сохранятся.", confirmLabel: "Обновить", run: refreshPrices,
          })}>Обновить по актуальным тарифам</button>
          {revision > 0 && <button type="button" className="btn btn--secondary" disabled={!canSave} onClick={() => void save("draft", true)}>Дублировать расчёт</button>}
          <div className="row">
            <button type="button" className="btn btn--quiet" onClick={() => guard("Открыть новый расчёт?", () => {
              if (revision > 0 || opened.input.eventId) openDraft(null);
              else { setData(newFinanceInput()); setDirty(false); setFeedback(""); setFailure(""); }
            })}>Новый расчёт</button>
            <button type="button" className="btn btn--quiet" onClick={() => confirm({ title: "Очистить калькулятор?", text: "Будут очищены поля открытого расчёта. Сохранённая версия останется в истории до следующего сохранения.", confirmLabel: "Очистить", run: () => change(() => newFinanceInput()) })}>Очистить калькулятор</button>
            {revision > 0 && <button type="button" className="btn btn--quiet" onClick={() => setRemove(true)}>Удалить расчёт</button>}
          </div>
        </div>
      </aside>
    </fieldset>
    <ConfirmDialog open={remove} title={`Удалить расчёт «${data.title}»?`} confirmLabel="Удалить расчёт" busy={busy} onConfirm={() => void deleteDraft()} onCancel={() => setRemove(false)} />
    {dialog}
  </>;
}

function TotalsGroup({ totals, tone }: { totals: FinanceTotals; tone: ProfitState }) {
  const economic = [
    ["Цена по справочнику", totals.standard], ["Услуги до корректировки", totals.subtotal], ["Корректировка", totals.adjustment],
    ["Автоматическая цена", totals.automaticRevenue], ["Выручка", totals.revenue],
    ["Ведущие", totals.roles.host], ["Менеджеры", totals.roles.sales], ["Остальные специалисты", totals.roles.other],
    ["Команда всего", totals.staffTotal], ["Дополнительные расходы", totals.expensesTotal], ["Себестоимость", totals.cost],
    ["Цена безубыточности", totals.breakeven],
  ] as const;
  const distribution = [
    { kind: "staff", label: "Команда", amount: totals.staffTotal }, { kind: "expense", label: "Прочие расходы", amount: totals.expensesTotal },
    { kind: "profit", label: "Прибыль", amount: totals.profit === null ? null : Math.max(0, totals.profit) },
  ];
  const distributionTotal = distribution.reduce((sum, item) => sum + (item.amount ?? 0), 0);
  const hasLoss = totals.profit !== null && totals.profit < 0 && totals.revenue !== null && totals.cost !== null;
  const axis = Math.max(totals.cost ?? 0, totals.revenue ?? 0);
  return <>
    <dl className="finance-metrics">
      <div className={`finance-profit finance-profit--${tone}`}><dt>Расчётная прибыль</dt><dd>{moneyText(totals.profit)}</dd></div>
      {economic.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{moneyText(value)}</dd></div>)}
      <div><dt>Маржинальность</dt><dd>{percentText(totals.margin)}</dd></div>
      <div><dt>Наценка на себестоимость</dt><dd>{percentText(totals.markup)}</dd></div>
    </dl>
    {hasLoss && axis > 0 ? <figure className="finance-chart">
      <figcaption>Доходы и расходы</figcaption>
      <div className="finance-chart-label"><span>Выручка</span><span>{moneyText(totals.revenue)}</span></div>
      <div className="finance-distribution" aria-hidden="true"><span className="finance-distribution--revenue" style={{ flexBasis: `${(totals.revenue ?? 0) * 100 / axis}%` }} /></div>
      <div className="finance-chart-label"><span>Себестоимость</span><span>{moneyText(totals.cost)}</span></div>
      <div className="finance-distribution" aria-hidden="true">{distribution.filter((item) => item.kind !== "profit").map((item) => (
        <span key={item.kind} className={`finance-distribution--${item.kind}`} style={{ flexBasis: `${(item.amount ?? 0) * 100 / axis}%` }} />
      ))}</div>
      <p className="error small">Дефицит {moneyText(Math.abs(totals.profit ?? 0))}</p>
    </figure> : distributionTotal > 0 && distribution.every((item) => item.amount !== null) && <figure className="finance-chart">
      <figcaption>Распределение выручки</figcaption>
      <div className="finance-distribution" aria-hidden="true">{distribution.map((item) => (
        <span key={item.kind} className={`finance-distribution--${item.kind}`} style={{ flexBasis: `${(item.amount ?? 0) * 100 / distributionTotal}%` }} />
      ))}</div>
      <ul className="finance-legend" aria-label="Распределение сумм">{distribution.filter((item) => item.amount).map((item) => <li key={item.kind}>
        <span className={`finance-distribution--${item.kind}`} aria-hidden="true" />{item.label} <b>{moneyText(item.amount)}</b>
      </li>)}</ul>
    </figure>}
  </>;
}
