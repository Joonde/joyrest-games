import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { noticesRepo, type Notice, type NoticesState } from "../data";

/** Как часто колокольчик сам проверяет новое (и сразу — при возврате на вкладку). */
const POLL_MS = 30_000;
const FILTERS = [
  { value: "all", label: "Все" },
  { value: "clients", label: "Клиенты" },
  { value: "events", label: "Мероприятия" },
  { value: "hidden", label: "Скрытые" },
] as const;
type NoticeFilter = (typeof FILTERS)[number]["value"];

function agoLabel(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} ч назад` : `${Math.floor(h / 24)} дн назад`;
}

/**
 * Колокольчик уведомлений в шапке студии. Владелец и менеджер по продажам (`clients`): обращения клиентов и клиенты,
 * которые ждут ответа в Telegram (касание строки — карточка клиента в «Клиентах»). Все: свои мероприятия — назначено,
 * изменено, снято, отменено (касание — карточка этого мероприятия в «Мероприятиях» календаря, раскрыта; решения владельца
 * 6 и 7 ноября 2026).
 */
export function NoticeBell({ clients = false }: { clients?: boolean }) {
  const navigate = useNavigate();
  const [state, setState] = useState<NoticesState | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NoticeFilter>("all");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef(false);
  const seenRequest = useRef<Promise<void> | null>(null);
  const panelId = useId();
  // Телефон и планшет: окно — во всю ширину экрана под кнопкой (у края колокольчика оно уезжало за левый край).
  const [panelTop, setPanelTop] = useState(0);
  useEffect(() => {
    if (!open) return;
    const place = () => setPanelTop(Math.round((buttonRef.current?.getBoundingClientRect().bottom ?? 0) + 8));
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { passive: true });
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place);
    };
  }, [open]);

  // Поколение ответов: открыли колокольчик и отметили прочитанным — ответы на запросы, ушедшие раньше, устарели
  // (в них прежнее число новых) и не должны вернуть погасшее число после закрытия (22 октября 2026, QA).
  const generation = useRef(0);

  const refresh = useCallback(() => {
    if (!noticesRepo || savingRef.current || document.visibilityState !== "visible") return;
    const asked = generation.current;
    noticesRepo
      .load()
      .then((fresh) => {
        if (asked === generation.current) setState(fresh);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (wrapRef.current?.contains(document.activeElement)) buttonRef.current?.focus();
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  /** Новое прочитано: на колокольчике остаются только ждущие ответа, точки у строк гаснут. */
  const markReadLocally = () =>
    setState((s) =>
      s ? { ...s, unread: s.items.filter((i) => i.kind === "waiting").length, items: s.items.map((i) => (i.kind !== "waiting" ? { ...i, unread: false } : i)) } : s,
    );

  // Закрыли любым способом (кнопка, касание мимо, Escape, переход к клиенту) — новое прочитано и здесь.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) markReadLocally();
    wasOpen.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (!next || !noticesRepo) return;
    setFilter("all");
    setError("");
    if (savingRef.current) return;
    // Открыли — новое прочитано: точки у строк остаются до закрытия, число на колокольчике гаснет.
    const repo = noticesRepo;
    generation.current += 1;
    const asked = generation.current;
    repo
      .load()
      .then((fresh) => {
        if (asked !== generation.current) return;
        setState(fresh);
        if (!fresh.items.some((n) => n.unread && n.kind !== "waiting")) return;
        const request = repo.markSeen().then(() => {
          // Отметка дошла до сервера: всё, что было запрошено до неё, — устарело.
          generation.current += 1;
          markReadLocally();
        }).catch(() => undefined);
        seenRequest.current = request;
        return request.finally(() => {
          if (seenRequest.current === request) seenRequest.current = null;
        });
      })
      .catch(() => undefined);
  }

  async function changeHidden(notice: Notice, hidden: boolean, control: HTMLButtonElement) {
    if (!noticesRepo || savingRef.current) return;
    savingRef.current = true;
    generation.current += 1;
    setSaving(true);
    setError("");
    try {
      await seenRequest.current;
      const fresh = await noticesRepo.setHidden(notice, hidden);
      if (document.activeElement === control) filtersRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
      setState(fresh);
    } catch {
      setError(hidden ? "Не удалось скрыть уведомление. Попробуйте ещё раз." : "Не удалось вернуть уведомление. Попробуйте ещё раз.");
      savingRef.current = false;
      refresh();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function go(n: Notice) {
    setOpen(false);
    // Своё мероприятие — сразу его карточка с «✅ Принял, готовлюсь» (а не просто календарь).
    if (n.kind === "event") navigate(`/studio/calendar?tab=events${n.eventId ? `&event=${encodeURIComponent(n.eventId)}` : ""}`);
    else if (n.kind === "client" && !n.clientId) navigate("/studio/clients");
    else navigate(`/studio/clients?id=${encodeURIComponent(n.clientId)}`);
  }

  const unread = state?.unread ?? 0;

  // Число новых — и во вкладке браузера: «(2) JoyRest Games» видно, даже когда открыта другая вкладка.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\+?\) /, "");
    document.title = unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${base}` : base;
  }, [unread]);
  useEffect(
    () => () => {
      document.title = document.title.replace(/^\(\d+\+?\) /, "");
    },
    [],
  );
  // После открытия новые прочитаны: на колокольчике остаются только ждущие ответа.
  const badge = open ? (state?.items.filter((i) => i.kind === "waiting").length ?? 0) : unread;
  const showingHidden = filter === "hidden";
  const items = showingHidden ? state?.hidden ?? [] : (state?.items ?? []).filter((n) => {
    if (filter === "clients") return n.kind !== "event";
    if (filter === "events") return n.kind === "event";
    return true;
  });
  const emptyLabel = showingHidden ? "Скрытых уведомлений нет." : filter === "clients" ? "Нет уведомлений о клиентах."
    : filter === "events" ? "Нет уведомлений о мероприятиях." : "Нет активных уведомлений.";
  const now = Date.now();

  return (
    <div className="notice-bell" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn--secondary menu-button notice-bell__button"
        aria-label={badge > 0 ? `Уведомления: новых ${badge}` : "Уведомления"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2.2 2.2 0 0 0 4 0"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {/* Число — рядом с кнопкой, а не внутри: внутри оно выступало за край и «распирало» кнопку. */}
      {badge > 0 && (
        <span className="notice-bell__count" aria-hidden="true">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      {open && (
        <div className="notice-panel" id={panelId} role="dialog" aria-label="Уведомления" style={{ ["--notice-top" as string]: `${panelTop}px` } as CSSProperties}>
          <p className="notice-panel__title">Уведомления</p>
          <div className="notice-filters" role="group" aria-label="Фильтры уведомлений" ref={filtersRef}>
            {FILTERS.filter(({ value }) => clients || value === "all" || value === "hidden").map(({ value, label }) => (
              <button type="button" className="notice-filter" key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setError(""); }}>
                {label}
              </button>
            ))}
          </div>
          {error && <p className="notice-error small" role="alert">{error}</p>}
          {items.length === 0 ? (
            <p className="notice-empty muted small">{emptyLabel}</p>
          ) : (
            <ul className="notice-list">
              {items.map((n) => (
                <li key={`${n.id}-${n.at}`} className={`notice-row${!showingHidden && (n.unread || n.kind === "waiting") ? " is-unread" : ""}`}>
                  <button type="button" className="notice-item" onClick={() => go(n)}>
                    <span className="notice-item__title">
                      {n.kind === "waiting" ? "⏰ " : n.unread && n.kind !== "event" ? "🔔 " : ""}
                      {n.title}
                    </span>
                    {n.name && <span className="notice-item__name">{n.name}</span>}
                    {n.line && <span className="notice-item__line">{n.line}</span>}
                    <span className="notice-item__when">{n.kind === "waiting" ? `ждёт ${agoLabel(now - n.at).replace(" назад", "")}` : agoLabel(now - n.at)}</span>
                  </button>
                  <button
                    type="button"
                    className="notice-action"
                    title={showingHidden ? "Вернуть уведомление" : "Скрыть уведомление"}
                    aria-label={showingHidden ? "Вернуть уведомление" : "Скрыть уведомление"}
                    aria-disabled={saving}
                    onClick={(event) => void changeHidden(n, !showingHidden, event.currentTarget)}
                  >
                    {showingHidden ? "Вернуть" : (
                      <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                        <path d="m5 5 10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                      </svg>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="btn btn--quiet btn--block"
            onClick={() => {
              setOpen(false);
              navigate(clients ? "/studio/clients?f=new" : "/studio/calendar?tab=events");
            }}
          >
            {clients ? "Все новые клиенты →" : "Мои мероприятия →"}
          </button>
        </div>
      )}
    </div>
  );
}
