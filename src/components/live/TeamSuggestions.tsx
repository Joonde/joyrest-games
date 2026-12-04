import { useEffect, useState, type FormEvent } from "react";
import { suggestionRule, suggestionValue, type SuggestionRule, type SuggestionValue, type TeamSuggestions } from "../../core/teamSuggestions";
import { acceptsAnswers } from "../../core/session";
import { teamSuggestionsRepo, type Participant, type Session } from "../../data";
import { useServerNow } from "./useServerNow";

function useSuggestions(session: Session, teamId: string | null) {
  const [snapshot, setSnapshot] = useState<TeamSuggestions | null>(null);
  const { step, startedAt } = session.state;
  useEffect(() => {
    setSnapshot(null);
    return teamSuggestionsRepo?.watch(session.id, step, teamId, setSnapshot, () => setSnapshot(null));
  }, [session.id, step, startedAt, teamId]);
  return snapshot;
}

function optionText(rule: SuggestionRule, value: SuggestionValue): string {
  if (rule.kind === "choice" && typeof value === "number") return rule.options[value] ?? "";
  if (rule.kind === "order" && Array.isArray(value)) return value.map((i) => rule.options[Number(i)]).filter(Boolean).join(" → ");
  if (rule.kind === "bet" && typeof value === "object" && !Array.isArray(value)) return `${rule.options[value.slot + 1]} · ${value.stake} фишек`;
  if (Array.isArray(value)) return value.map((item, i) => `${i + 1}. ${item || "—"}`).join(" · ");
  return String(value);
}

function CaptainSuggestions({ session, teamId, rule, onText }: {
  session: Session;
  teamId: string;
  rule: SuggestionRule;
  onText: (value: string) => void;
}) {
  const snapshot = useSuggestions(session, teamId);
  if (!snapshot || snapshot.total === 0) return null;
  return (
    <section className="card stack stack--tight" aria-label="Подсказки команды">
      <h2>Подсказки команды</h2>
      <p className="muted small" role="status">Предложили: {snapshot.count} из {snapshot.total}</p>
      {snapshot.options.length > 0 && <ul>
        {snapshot.options.map(({ value, count }) => (
          <li key={JSON.stringify(value)}>
            {rule.kind === "text" && typeof value === "string"
              ? <button type="button" className="btn btn--quiet" onClick={() => onText(value)}>{value} · {count}</button>
              : <>{optionText(rule, value)} · {count}</>}
          </li>
        ))}
      </ul>}
    </section>
  );
}

function fieldsFor(rule: SuggestionRule, value: SuggestionValue | null): string[] {
  if (rule.kind === "bet") {
    return value && typeof value === "object" && !Array.isArray(value) ? [String(value.slot), String(value.stake)] : ["", ""];
  }
  if (rule.kind === "order") return Array.from({ length: rule.options.length }, (_, i) => String(Array.isArray(value) ? (value[i] ?? "") : ""));
  if (rule.kind === "pictures" || rule.kind === "words") return Array.from({ length: rule.max }, (_, i) => String(Array.isArray(value) ? (value[i] ?? "") : ""));
  return [typeof value === "string" || typeof value === "number" ? String(value) : ""];
}

function fromFields(rule: SuggestionRule, fields: string[]): SuggestionValue | null {
  switch (rule.kind) {
    case "order": return suggestionValue(rule, fields.map((field) => field === "" ? NaN : Number(field)));
    case "choice":
    case "number": return suggestionValue(rule, fields[0]?.trim() ? Number(fields[0].replace(",", ".")) : null);
    case "bet": return suggestionValue(rule, fields.every((field) => field.trim()) ? { slot: Number(fields[0]), stake: Number(fields[1]) } : null);
    case "words":
    case "pictures": return suggestionValue(rule, fields);
    case "text": return suggestionValue(rule, fields[0]);
  }
}

function MemberSuggestion({ session, rule }: { session: Session; rule: SuggestionRule }) {
  const [draft, setDraft] = useState(() => fieldsFor(rule, null));
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const now = useServerNow(500, session.state.stage === "question");
  const open = acceptsAnswers(session.state, now);
  const { step, startedAt } = session.state;
  useEffect(() => {
    let alive = true;
    teamSuggestionsRepo?.getOwn(session.id, step).then((value) => {
      if (!alive) return;
      setDraft(fieldsFor(rule, value));
      setSaved(value !== null);
    }).catch(() => undefined).finally(() => {
      if (alive) setLoaded(true);
    });
    return () => { alive = false; };
    // Содержимое вопроса стабильно до смены ключа формы.
  }, [session.id, step, startedAt]);
  const normalized = fromFields(rule, draft);

  function update(i: number, value: string) {
    setDraft((fields) => fields.map((field, index) => index === i ? value : field));
    setSaved(false);
    setError(false);
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!teamSuggestionsRepo || !loaded || normalized === null || !open || busy) return;
    setBusy(true);
    setError(false);
    try {
      await teamSuggestionsRepo.submit(session.id, step, startedAt, normalized);
      setSaved(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const fields = draft.map((field, i) => {
    if (rule.kind === "choice" || rule.kind === "order" || (rule.kind === "bet" && i === 0)) {
      const bet = rule.kind === "bet";
      // Сохраняем исходные индексы, в том числе после «50 на 50».
      const entries = rule.options.map((option, index) => [option, index] as const).filter(([, index]) => !rule.unavailable?.includes(index));
      return (
        <label className="field" key={i}>
          {rule.kind === "order" ? `Место ${i + 1}` : bet ? "Ячейка" : "Вариант"}
          <select value={field} onChange={(event) => update(i, event.target.value)} disabled={entries.length === 0}>
            <option value="">Выберите</option>
            {entries.map(([option, index]) => <option key={index} value={bet ? index - 1 : index}>{option}</option>)}
          </select>
        </label>
      );
    }
    const label = rule.kind === "bet" ? "Фишек" : rule.kind === "number" ? "Число" : rule.kind === "pictures" ? `Картинка ${i + 1}` : rule.kind === "words" ? `Слово ${i + 1}` : "Ответ";
    return (
      <label className="field" key={i}>
        {label}
        <input inputMode={rule.kind === "number" ? "decimal" : rule.kind === "bet" ? "numeric" : "text"}
          value={field} onChange={(event) => update(i, event.target.value)} maxLength={120} />
      </label>
    );
  });

  if (!open) return null;
  return (
    <form className="card stack stack--tight" onSubmit={(event) => void send(event)}>
      <h2>Подсказка капитану</h2>
      <fieldset disabled={busy || !loaded}>{fields}</fieldset>
      <button className="btn btn--secondary btn--block" disabled={!loaded || busy || saved || normalized === null}>
        {busy ? "Отправляем…" : saved ? "Подсказка отправлена" : "Предложить капитану"}
      </button>
      {error && <p className="error" role="alert">Подсказка не отправлена. Обновите ответ и попробуйте ещё раз.</p>}
    </form>
  );
}

export function TeamSuggestionPanel({ session, teamId, isCaptain, onText }: {
  session: Session;
  teamId: string;
  isCaptain: boolean;
  onText: (value: string) => void;
}) {
  const now = useServerNow(500, session.state.stage === "question" && session.teamFormation != null);
  const rule = session.teamFormation && acceptsAnswers(session.state, now) ? suggestionRule(session, teamId) : null;
  if (!teamSuggestionsRepo || !rule) return null;
  const key = `${teamId}:${session.state.step}:${session.state.startedAt}:${rule.kind}`;
  return isCaptain
    ? <CaptainSuggestions key={key} session={session} teamId={teamId} rule={rule} onText={onText} />
    : <MemberSuggestion key={key} session={session} rule={rule} />;
}

function HostSuggestionCount({ session }: { session: Session }) {
  const snapshot = useSuggestions(session, null);
  return snapshot && snapshot.total > 0 ? <p className="muted small" role="status">Предложили: {snapshot.count} из {snapshot.total}</p> : null;
}

export function HostTeamSuggestions({ session, participants }: { session: Session; participants: Participant[] }) {
  if (!session.teamFormation || !teamSuggestionsRepo || !participants.some((p) => p.kind === "team" && suggestionRule(session, p.id))) return null;
  return <HostSuggestionCount key={`${session.state.step}:${session.state.startedAt}`} session={session} />;
}
