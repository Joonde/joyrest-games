import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { HostGate } from "../../components/HostGate";
import { LoadFailedInline, Loading } from "../../components/Status";
import { TopBar } from "../../components/TopBar";
import { ACTIVITY_ACTIONS, ACTIVITY_CATEGORIES, ACTIVITY_DAYS, ACTIVITY_ID, ACTIVITY_SURFACES, type ActivityEntry } from "../../core/activity";
import { activityRepo, useLoad, type ActivityRepository } from "../../data";
import { NotFound } from "../NotFound";

const dateTime = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "short", timeStyle: "long",
});

export function Activity() {
  const repo = activityRepo;
  if (!repo) return <NotFound />;
  return (
    <HostGate requireAdmin skeleton={<Loading />}>
      {() => <ActivityContent repo={repo} />}
    </HostGate>
  );
}

function ActivityContent({ repo }: { repo: ActivityRepository }) {
  const [params, setParams] = useSearchParams();
  const [state, retry] = useLoad(() => repo.load(params), [params.toString()]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of ["category", "actor", "days", "q"]) {
      const value = data.get(key);
      if (typeof value === "string" && value.trim()) next.set(key, value.trim());
    }
    setParams(next);
  }

  function page(before: string | null) {
    const next = new URLSearchParams(params);
    if (before) next.set("before", before);
    else next.delete("before");
    setParams(next);
    window.scrollTo({ top: 0 });
  }

  return (
    <main className="page stack">
      <TopBar title="Журнал действий" actions={[{ label: "В студию", to: "/studio" }]} />
      <section className="card stack">
        <p className="small muted">Ключевые действия команды и сбои в играх за последние {ACTIVITY_DAYS} дней.</p>
        {state.status === "loading" && <Loading text="Загружаем журнал…" />}
        {state.status === "error" && (
          <div className="stack">
            <LoadFailedInline onRetry={retry} />
            {params.size > 0 && <button className="btn btn--quiet" type="button" onClick={() => setParams({})}>Сбросить фильтры</button>}
          </div>
        )}
        {state.status === "ready" && (
          <>
            <form key={params.toString()} onSubmit={applyFilters} className="stack">
              <div className="activity-filters">
                <label className="field">
                  Раздел
                  <select name="category" defaultValue={params.get("category") ?? ""}>
                    <option value="">Все записи</option>
                    {Object.entries(ACTIVITY_CATEGORIES).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
                  </select>
                </label>
                <label className="field">
                  Сотрудник
                  <select name="actor" defaultValue={params.get("actor") ?? ""}>
                    <option value="">Все сотрудники</option>
                    {state.data.people.map(({ id, name }) => <option value={id} key={id}>{name || id}</option>)}
                  </select>
                </label>
                <label className="field">
                  Период
                  <select name="days" defaultValue={params.get("days") ?? ""}>
                    <option value="">Последние {ACTIVITY_DAYS} дней</option>
                    <option value="7">Последние 7 дней</option>
                    <option value="1">Последние 24 часа</option>
                  </select>
                </label>
                <label className="field">
                  Код игры, ID карточки или запроса
                  <input name="q" type="search" pattern={ACTIVITY_ID.source} maxLength={160} defaultValue={params.get("q") ?? ""} />
                </label>
              </div>
              <div className="actions">
                <button className="btn" type="submit">Найти</button>
                {params.size > 0 && <button className="btn btn--quiet" type="button" onClick={() => setParams({})}>Сбросить фильтры</button>}
                <button className="btn btn--quiet" type="button" onClick={retry}>Обновить</button>
              </div>
            </form>
            {state.data.entries.length === 0 && <p className="muted">Записей за выбранный период нет.</p>}
            <ul className="activity-list">
              {state.data.entries.map((entry) => <ActivityRow key={entry.id} entry={entry} />)}
            </ul>
            {(params.has("before") || state.data.next) && (
              <div className="actions">
                {params.has("before") && <button className="btn btn--quiet" type="button" onClick={() => page(null)}>К новым записям</button>}
                {state.data.next && <button className="btn btn--secondary" type="button" onClick={() => page(state.data.next)}>Более ранние записи</button>}
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const id = entry.subjectId ? encodeURIComponent(entry.subjectId) : null;
  const card = id && (entry.category === "clients" ? { to: `/studio/clients?id=${id}`, label: "Карточка клиента" }
    : entry.category === "events" ? { to: `/studio/calendar?tab=events&event=${id}`, label: "Карточка мероприятия" }
    : entry.category === "games" && !entry.surface && entry.action !== "gameDelete" ? { to: `/studio/games/${id}`, label: "Карточка игры" } : null);
  const failed = entry.status !== null && entry.status >= 400;
  return (
    <li className="activity-row">
      <div className="activity-row__heading">
        <strong>{ACTIVITY_ACTIONS[entry.action] ?? entry.action}</strong>
        <time dateTime={new Date(entry.at).toISOString()} className="small muted">{dateTime.format(entry.at)}</time>
      </div>
      <p className="small muted">
        {[entry.actorName ?? entry.actorId, entry.surface ? ACTIVITY_SURFACES[entry.surface] : ACTIVITY_CATEGORIES[entry.category],
          entry.sessionCode && `Код игры ${entry.sessionCode}`, failed && `Ошибка HTTP ${entry.status}`].filter(Boolean).join(" · ")}
      </p>
      {card && <Link className="small" to={card.to}>{card.label} →</Link>}
      <details className="activity-details">
        <summary className="small">Подробности</summary>
        <dl className="plan-facts small">
          <dt>ID запроса</dt><dd>{entry.requestId}</dd>
          <dt>Версия сервера</dt><dd>{entry.version}</dd>
          {entry.subjectId && <><dt>ID объекта</dt><dd>{entry.subjectId}</dd></>}
          {entry.status !== null && <><dt>Статус HTTP</dt><dd>{entry.status}</dd></>}
          {entry.detail && <><dt>Сведения</dt><dd>{entry.detail}</dd></>}
          {entry.browser && <><dt>Браузер</dt><dd>{entry.browser}</dd></>}
          {entry.location && <><dt>Модуль</dt><dd>{entry.location}</dd></>}
        </dl>
      </details>
    </li>
  );
}
