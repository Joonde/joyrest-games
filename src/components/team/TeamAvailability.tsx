import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { TEAM_STATUS, type TeamStatus, type TeamStatusRow } from "../../core/agencyAvailability";
import { dayTitle, rangeLabel } from "../../core/calendar";
import { PROFESSIONS } from "../../core/professions";
import { calendarRepo, errorCodeOf, teamRepo } from "../../data";
import { Fold } from "../Fold";

const REFRESH_MS = 15_000;
const COUNTS: TeamStatus[] = ["free", "booked", "busy", "unknown"];

export function useTeamAvailability(enabled: boolean) {
  const [members, setMembers] = useState<TeamStatusRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [denied, setDenied] = useState(false);
  const [revision, setRevision] = useState(0);
  const membershipChanged = useCallback((uid: string, active: boolean) => {
    if (!active) setMembers((current) => current?.filter((member) => member.uid !== uid) ?? null);
    setRevision((value) => value + 1);
  }, []);
  useEffect(() => {
    const repo = calendarRepo;
    if (!repo || !enabled) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const fresh = await repo.teamStatus();
        if (active) {
          setMembers(fresh);
          setFailed(false);
          setDenied(false);
        }
      } catch (error) {
        if (active) {
          const code = errorCodeOf(error);
          if (code === "permission-denied" || code === "unauthenticated") {
            setMembers(null);
            setDenied(true);
          }
          setFailed(true);
        }
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, revision]);
  return { membershipChanged, members: enabled ? members : null, failed: enabled && failed, denied: enabled && denied };
}

export function TeamAvatar({ uid, name, avatar, status }: { uid: string; name: string; avatar?: string | null; status?: TeamStatus }) {
  const url = avatar && teamRepo ? teamRepo.imageUrl(uid, "avatar", avatar) : null;
  return (
    <span className="team-mini-avatar" aria-hidden="true">
      {url ? <img src={url} alt="" decoding="async" loading="lazy" /> : <span>{name.trim().slice(0, 1).toUpperCase() || "J"}</span>}
      {status && <span className={`team-status-dot team-status-dot--${status}`} />}
    </span>
  );
}

export function AvailabilityLabel({ member }: { member: TeamStatusRow }) {
  const available = member.availabilityNow ?? (member.status === "booked" ? "unknown" : member.status);
  const rightNow = member.current ? "На мероприятии" : member.reservedNow ? "Зарезервировано сейчас" : TEAM_STATUS[available];
  const today = member.status === "booked" && !member.current ? "Есть мероприятие · " : "";
  return <span className="team-status-label">{today}{rightNow}{member.conflict && <b> · Конфликт расписания</b>}</span>;
}

function AvailabilityLink({ member }: { member: TeamStatusRow }) {
  const tab = member.owner || member.profession === "host" ? "team" : "pros";
  const query = new URLSearchParams({ tab, member: member.uid });
  return (
    <li>
      <Link to={`/studio/team?${query}`} className="team-sidebar__person">
        <TeamAvatar {...member} />
        <span><strong>{member.name}</strong><AvailabilityLabel member={member} /></span>
      </Link>
      {member.events.length > 0 && <ul className="team-sidebar__times muted small" aria-label={`Время мероприятий: ${member.name}`}>
        {member.events.map((event, index) => <li key={`${event.day}/${event.start}/${index}`}>{event.completed && "Проведено · "}{dayTitle(event.day)}, {rangeLabel(event.start, event.end)}</li>)}
      </ul>}
      {(member.reservations?.length ?? 0) > 0 && <ul className="team-sidebar__times muted small" aria-label={`Ожидают подтверждения: ${member.name}`}>
        {member.reservations.map((event, index) => <li key={`${event.day}/${event.start}/${index}`}>Ожидает подтверждения · {dayTitle(event.day)}, {rangeLabel(event.start, event.end)}</li>)}
      </ul>}
      {member.currentBlock && (member.currentBlock.kind === "busy" || (!member.current && !member.reservedNow)) && <p className="team-sidebar__times muted small">
        {member.currentBlock.kind === "busy" ? "Личный календарь" : "Резерв времени"} · {rangeLabel(member.currentBlock.start, member.currentBlock.end)}
      </p>}
    </li>
  );
}

export function TeamAvailabilityPanel({ members, failed, denied }: ReturnType<typeof useTeamAvailability>) {
  const byProfession = PROFESSIONS.map((profession) => ({
    ...profession, members: (members ?? []).filter((person) => (person.owner ? "host" : person.profession) === profession.id),
  }));
  return (
    <aside className="team-sidebar" aria-label="Доступность команды">
      <Fold title="Доступность команды" open={window.matchMedia("(min-width: 900px)").matches}>
        {denied ? <p className="muted small" role="status">Доступ к календарю команды закрыт.</p> : failed && <p className="muted small" role="status">Не удалось обновить статусы{members ? ". Показаны последние данные." : "."}</p>}
        {!members && !failed && <p className="muted small" role="status">Загрузка статусов…</p>}
        {members && <ul className="meta" aria-label="Количество сотрудников по статусам">
          {COUNTS.map((status) => <li key={status}>{TEAM_STATUS[status]}: {members.filter((m) => m.status === status).length}</li>)}
        </ul>}
        {byProfession.filter((p) => p.members.length > 0).map((p) => (
          <Fold key={p.id} title={p.title} value={p.members.length} open>
            <ul className="team-sidebar__members">{p.members.map((m) => <AvailabilityLink member={m} key={m.uid} />)}</ul>
          </Fold>
        ))}
      </Fold>
    </aside>
  );
}
