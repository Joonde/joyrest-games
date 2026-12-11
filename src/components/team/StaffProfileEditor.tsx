import { useState, type FormEvent } from "react";
import { EXPERIENCE, MAX_STAFF_AMOUNT, STAFF_NOTE_MAX, STAFF_STYLE_MAX, TARIFF_KIND, TRANSPORT, experienceFromDate, toHundredths, type AgencyStaffProfile, type StaffDetails, type StaffStyle, type Tariff } from "../../core/agencyStaff";
import { todayMoscow } from "../../core/calendar";
import { errorCodeOf, staffRepo } from "../../data";
import { Fold } from "../Fold";

export function StaffProfileEditor({ member, styles, onSaved, onRefresh }: {
  member: StaffDetails;
  styles: StaffStyle[];
  onSaved: (profile: AgencyStaffProfile) => void;
  onRefresh: () => void;
}) {
  const [form, setForm] = useState(member.profile);
  const [kind, setKind] = useState<Tariff["kind"] | "">(form.tariff?.kind ?? "");
  const [amount, setAmount] = useState(form.tariff && "kopecks" in form.tariff ? String(form.tariff.kopecks / 100) : "");
  const [percent, setPercent] = useState(form.tariff && "basisPoints" in form.tariff ? String(form.tariff.basisPoints / 100) : "");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [outdated, setOutdated] = useState(false);
  const legacyExperience = experienceFromDate(member.experienceSince, todayMoscow());

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!staffRepo || busy || outdated) return;
    const kopecks = toHundredths(amount);
    const basisPoints = toHundredths(percent);
    let tariff: Tariff | null = null;
    if (kind) {
      if (kind !== "percent" && (kopecks === null || kopecks > MAX_STAFF_AMOUNT)) {
        setFeedback("Укажите сумму в рублях с точностью до копейки.");
        return;
      }
      if ((kind === "percent" || kind === "mixed") && (basisPoints === null || basisPoints > 10_000)) {
        setFeedback("Укажите процент от 0 до 100 с точностью до сотой.");
        return;
      }
      if (kind === "percent" && basisPoints !== null) tariff = { kind, basisPoints };
      else if (kind === "mixed" && kopecks !== null && basisPoints !== null) tariff = { kind, kopecks, basisPoints };
      else if (kind !== "percent" && kind !== "mixed" && kopecks !== null) tariff = { kind, kopecks };
    }
    setBusy(true);
    setFeedback("");
    try {
      const saved = await staffRepo.saveProfile(member.uid, { ...form, tariff });
      setForm(saved);
      onSaved(saved);
      setFeedback("Карточка сохранена.");
    } catch (error) {
      const conflict = errorCodeOf(error) === "conflict";
      setOutdated(conflict);
      setFeedback(conflict ? "Карточку изменили в другом окне. Обновите данные перед сохранением." : "Карточку не удалось сохранить. Проверьте данные и соединение.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Fold title="Тариф и внутренняя карточка">
      <form className="stack stack--tight" onSubmit={save}>
        <label className="field">
          <span className="field__label">Внутренний тариф</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="">Не установлен</option>
            {Object.entries(TARIFF_KIND).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {kind && kind !== "percent" && <label className="field">
          <span className="field__label">Сумма, ₽</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>}
        {(kind === "percent" || kind === "mixed") && <label className="field">
          <span className="field__label">Процент от заказа</span>
          <input inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />
        </label>}
        <label className="field">
          <span className="field__label">Опыт работы</span>
          <select value={form.experience ?? ""} onChange={(e) => setForm({ ...form, experience: (e.target.value || null) as AgencyStaffProfile["experience"] })}>
            <option value="">{legacyExperience ? `${EXPERIENCE[legacyExperience]} (по дате стажа)` : "Не указано"}</option>
            {Object.entries(EXPERIENCE).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Личный транспорт</span>
          <select value={form.transport ?? ""} onChange={(e) => setForm({ ...form, transport: (e.target.value || null) as AgencyStaffProfile["transport"] })}>
            <option value="">Не указано</option>
            {Object.entries(TRANSPORT).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <fieldset className="staff-style-options">
          <legend>Стили ведения</legend>
          <div className="row">
            {styles.map((style) => <button type="button" className="pick-chip" key={style.id} aria-pressed={form.styles.includes(style.id)} onClick={() => {
              setForm({ ...form, styles: form.styles.includes(style.id) ? form.styles.filter((id) => id !== style.id) : [...form.styles, style.id] });
            }}>{style.name}</button>)}
          </div>
        </fieldset>
        <label className="field">
          <span className="field__label">Внутреннее описание</span>
          <textarea value={form.note} rows={3} maxLength={STAFF_NOTE_MAX} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </label>
        <div className="row">
          <button type="submit" className="btn btn--secondary" disabled={busy || outdated}>Сохранить карточку</button>
          {outdated && <button type="button" className="btn btn--quiet" onClick={onRefresh}>Обновить данные</button>}
        </div>
        {feedback && <p className="small" role="status">{feedback}</p>}
      </form>
    </Fold>
  );
}

export function StaffStylesEditor({ styles, onSaved }: { styles: StaffStyle[]; onSaved: (style: StaffStyle) => void }) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!staffRepo || busy || !name.trim()) return;
    setBusy(true);
    setFeedback("");
    try {
      const saved = await staffRepo.saveStyle(name, id || undefined);
      onSaved(saved);
      setId(saved.id);
      setName(saved.name);
      setFeedback("Стиль сохранён.");
    } catch (error) {
      setFeedback(errorCodeOf(error) === "already-exists" ? "Стиль с таким названием уже есть." : "Стиль не удалось сохранить.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Fold title="Справочник стилей ведения">
      <form className="stack stack--tight" onSubmit={save}>
        <label className="field">
          <span className="field__label">Стиль</span>
          <select value={id} onChange={(e) => {
            setId(e.target.value);
            setName(styles.find((style) => style.id === e.target.value)?.name ?? "");
            setFeedback("");
          }}>
            <option value="">Добавить стиль</option>
            {styles.map((style) => <option key={style.id} value={style.id}>{style.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Название стиля</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={STAFF_STYLE_MAX} required />
        </label>
        <button type="submit" className="btn btn--secondary" disabled={busy || !name.trim()}>{id ? "Сохранить название" : "Добавить стиль"}</button>
        {feedback && <p className="small" role="status">{feedback}</p>}
      </form>
    </Fold>
  );
}
