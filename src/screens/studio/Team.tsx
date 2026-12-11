import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { calendarRepo, permissions, staffRepo, teamRepo, useLoad, usersRepo, type HostAccount, type TeamMember, type UserProfile } from "../../data";
import type { TeamStatusRow } from "../../core/agencyAvailability";
import { Tabs } from "../../components/Tabs";
import { PROFESSIONS, professionOf } from "../../core/professions";
import { HostsManager, useHostAdmin } from "../Admin";
import { ActionMenu } from "../../components/Menu";
import { accessRoleTitle } from "../../core/accessRoles";
import { levelTitle } from "../../core/levels";
import { pointsLabel } from "../../core/points";
import { HostGate } from "../../components/HostGate";
import { ListSkeleton, StudioSkeleton } from "../../components/Skeleton";
import { LoadFailedInline } from "../../components/Status";
import { TeamCard } from "../../components/team/TeamCard";
import { TeamAvailabilityPanel, useTeamAvailability } from "../../components/team/TeamAvailability";
import { TopBar } from "../../components/TopBar";
import { studioActions } from "./Studio";
import { StaffGuides } from "./StaffGuides";

const NONE: TeamMember[] = [];

/**
 * «Команда JoyRest» (CLAUDE.md, раздел 3): вкладка «Команда» — карточки всех ведущих; у владельца
 * вторая вкладка «Управление ведущими» (добавить, отключить, баллы). `/admin` открывает её сразу.
 */
export function Team({ manage = false }: { manage?: boolean }) {
  return (
    <HostGate skeleton={<StudioSkeleton />}>
      {(_user, profile) => <TeamPage profile={profile} manage={manage} />}
    </HostGate>
  );
}

type TeamTab = "team" | "pros" | "guides" | "manage";

function TeamPage({ profile, manage }: { profile: UserProfile; manage: boolean }) {
  const [params, setParams] = useSearchParams();
  const canManage = permissions.canManageHosts(profile);
  const canSeeAvailability = Boolean(calendarRepo) && permissions.canViewTeamCalendar(profile);
  const availability = useTeamAvailability(canSeeAvailability && params.get("tab") !== "guides");
  // Firebase-версия без «Команды»: у владельца сразу управление.
  const raw = params.get("tab");
  const tab: TeamTab = canManage && (raw === "manage" || (raw !== "team" && raw !== "pros" && raw !== "guides" && manage) || !teamRepo) ? "manage" : raw === "pros" ? "pros" : raw === "guides" ? "guides" : "team";
  const actions = [{ label: "В студию", to: "/studio" }, ...studioActions(profile)];
  return (
    <main className={tab === "manage" && !canSeeAvailability ? "page" : "page page--wide"}>
      <TopBar title="Команда JoyRest" actions={actions} />
      {teamRepo && (
        <Tabs
          idPrefix="team"
          label="Команда и управление"
          value={tab}
          scroll
          onChange={(next) => setParams({ tab: next }, { replace: true })}
          items={[
            { id: "team", label: "Ведущие" },
            { id: "pros", label: "Профессии JoyRest" },
            { id: "guides", label: "Инструкции" },
            ...(canManage ? [{ id: "manage" as const, label: "Управление" }] : []),
          ]}
        />
      )}
      <div className={canSeeAvailability && tab !== "guides" ? "team-workspace" : undefined}>
        <div id={`team-panel-${tab}`} role={teamRepo ? "tabpanel" : undefined} className="stack">
          {tab === "manage" ? <HostsManager profile={profile} onMembershipChanged={availability.membershipChanged} availability={availability.members} /> : tab === "guides" ? <StaffGuides profile={profile} /> : (
            <TeamList onMembershipChanged={availability.membershipChanged} pros={tab === "pros"} profile={profile} canManage={canManage} availability={availability.members} selectedMember={params.get("member")} />
          )}
        </div>
        {canSeeAvailability && tab !== "guides" && <TeamAvailabilityPanel {...availability} />}
      </div>
    </main>
  );
}

const NO_HOSTS: HostAccount[] = [];

function TeamList({ pros, profile, canManage, availability, selectedMember, onMembershipChanged }: {
  pros: boolean;
  profile: UserProfile;
  canManage: boolean;
  availability: TeamStatusRow[] | null;
  selectedMember: string | null;
  onMembershipChanged: (uid: string, active: boolean) => void;
}) {
  // Статусы меняются часто, а карточки перечитываем только при изменении состава или данных участника.
  const roster = JSON.stringify(availability?.map(({ uid, name, profession, avatar, owner }) => [uid, name, profession, avatar, owner]) ?? []);
  const [state, retry] = useLoad(() => (teamRepo ? teamRepo.list() : Promise.resolve(NONE)), [roster]);
  useEffect(() => {
    if (!selectedMember || state.status !== "ready") return;
    const card = document.getElementById(`team-member-${selectedMember}`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "nearest" });
  }, [selectedMember, state.status, pros]);
  // Владельцу — те же действия, что в «Управлении», прямо на карточках (решение владельца 15 октября 2026).
  const [accounts, , updateAccounts] = useLoad(() => (canManage ? usersRepo.listHosts() : Promise.resolve(NO_HOSTS)), [canManage, roster]);
  const admin = useHostAdmin(profile, updateAccounts, { onMembershipChanged });
  const byUid = new Map((accounts.status === "ready" ? accounts.data : NO_HOSTS).map((h) => [h.uid, h]));
  const adminOf = (uid: string) => {
    const host = canManage ? byUid.get(uid) : undefined;
    if (!host || host.role === "admin") return undefined;
    const actions = admin.actionsFor(host, true);
    if (actions.length === 0) return undefined;
    return (
      <>
        <ul className="meta" aria-label={`Статус: ${host.name}`}>
          <li className={host.active ? undefined : "error"}>{host.active ? "активен" : "отключён"}</li>
          {accessRoleTitle(host.accessRole) && <li>Роль: {accessRoleTitle(host.accessRole)}</li>}
          {staffRepo && professionOf(host.profession) === "host" && <li>{levelTitle(host.level) ?? "Без квалификации"}</li>}
          {staffRepo && professionOf(host.profession) === "host" && <li>{pointsLabel(host.points ?? 0)}</li>}
        </ul>
        <ActionMenu className="staff-menu" icon="dots" label={`Действия: ${host.name}`} actions={actions} />
      </>
    );
  };
  if (!teamRepo) return <p className="muted">Команда доступна на своём сервере JoyRest.</p>;
  if (state.status === "loading") return <ListSkeleton />;
  if (state.status === "error") return <LoadFailedInline onRetry={retry} />;
  const isHost = (m: TeamMember) => m.owner || professionOf(m.profession) === "host";
  // Профессии — по группам: сначала диджеи, потом музыканты и т.д. (порядок списка профессий).
  const order = (m: TeamMember) => PROFESSIONS.findIndex((p) => p.id === professionOf(m.profession));
  const availabilityByUid = new Map(availability?.map((row) => [row.uid, row] as const));
  const members = state.data.filter((m) => byUid.get(m.uid)?.active !== false && (pros ? !isHost(m) : isHost(m))).sort((a, b) => (pros ? order(a) - order(b) : 0));
  return (
    <>
      <p className="muted">
        {pros ? "Диджеи, музыканты, фокусники, повара и другие профессии JoyRest." : "Ведущие JoyRest. Свою карточку можно изменить в «Моём профиле»."}
      </p>
      {pros && members.length === 0 && <p className="muted">Пока никого — владелец добавит их в «Управлении».</p>}
      <ul className="team-grid">
        {members.map((member) => (
          <li key={member.uid} id={`team-member-${member.uid}`} tabIndex={-1}>
            <TeamCard member={member} admin={adminOf(member.uid)} availability={availabilityByUid.get(member.uid)} />
          </li>
        ))}
      </ul>
      {canManage && admin.created && (
        <p className="card" role="status">
          Новый временный пароль для {admin.created.account.name}: <b className="cal-feed-url">{admin.created.temporaryPassword}</b> — покажется один раз, передайте лично.
        </p>
      )}
      {canManage && (
        <p className="muted small">Добавить человека — во вкладке «Управление».</p>
      )}
      {admin.elements}
    </>
  );
}
