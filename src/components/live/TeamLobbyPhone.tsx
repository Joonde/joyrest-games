/**
 * Телефон гостя в управляемом командном лобби (ТЗ 5.2–5.3, 6.1, 6.2, 6.5, 9.2; часть 1в).
 *
 * Своя команда и капитанство берутся только из `GET /team-lobby` (`me.teamId`, `me.isCaptain`): общий список команд в
 * этом режиме без капитанов, а чужие составы гостю закрыты. Общий поток лобби лишь сообщает «составы изменились» —
 * телефон после него перечитывает свой снимок (одно чтение на событие; сервер рассылает событие с паузой).
 *
 * Гость без команды тоже раз в 30 секунд сообщает «я на связи»: в «Случайно» сервер делит только тех, кто на связи.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { formatSessionCode } from "../../core/code";
import { randomEmoji, splitEmoji, withEmoji } from "../../core/emoji";
import { cleanName, isValidName, NAME_MAX_LENGTH } from "../../core/names";
import { canChooseTeam, canCreateTeam, formationPhrase, phoneLobbyStatus, plural } from "../../core/teamFormation";
import { errorCodeOf, participantsRepo, teamLobbyRepo, type Participant, type Session, type TeamLobbySnapshot } from "../../data";
import { teamColorVar } from "../../themes/registry";
import { EmojiPicker } from "../EmojiPicker";
import { NameText } from "../NameText";
import "./teamLobby.css";

/** Как часто телефон сообщает «я на связи» (как в игре). */
const HEARTBEAT_MS = 30_000;

/** Машинные коды отказов → понятный текст (ТЗ 17). */
const ERRORS: Record<string, string> = {
  "team-full": "В этой команде уже нет мест. Выберите другую.",
  "team-limit": "Команд уже столько, сколько разрешил ведущий. Присоединитесь к одной из них.",
  "team-name-taken": "Такое название уже есть. Выберите другое.",
  "already-assigned": "Сначала покиньте текущую команду.",
  "not-captain": "Название команды меняет капитан.",
  "formation-changed": "Состав изменился ведущим. Экран обновлён.",
  playing: "Игра уже началась: ведущий распределит вас при первой возможности.",
  "no-capacity-late": "Пока нет свободных мест. Оставайтесь на странице — ведущий вас увидит.",
  "failed-precondition": "Игра изменилась. Повторите действие на свежем экране.",
  "invalid-argument": "Этой команды уже нет. Список обновлён.",
  unavailable: "Нет связи. Проверьте интернет и нажмите ещё раз.",
};

export function lobbyPhoneError(error: unknown): string {
  return ERRORS[errorCodeOf(error)] ?? "Не получилось. Проверьте интернет и попробуйте снова.";
}

export interface ManagedLobby {
  snapshot: TeamLobbySnapshot | null;
  /** Последнее чтение не удалось — показываем «нет связи», данные — прежние. */
  offline: boolean;
  refresh: () => Promise<void>;
  /** Своя галочка «Не хочу быть капитаном» сразу после нажатия (поток лобби её не присылает). */
  setNoCaptain: (value: boolean) => void;
}

/**
 * Лобби глазами этого телефона: снимок + подписка. Работает и во время игры: ведущий может перевести гостя в другую
 * команду или найти место опоздавшему (ТЗ 7.4, 9.2).
 */
export function useManagedLobby(session: Session, enabled: boolean): ManagedLobby {
  const [snapshot, setSnapshot] = useState<TeamLobbySnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const busy = useRef(false);
  const again = useRef(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!enabled || !teamLobbyRepo) return;
    // Событие пришло, пока читаем, — перечитаем ещё раз после, а не параллельно.
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        try {
          const fresh = await teamLobbyRepo.get(session.id);
          if (!alive.current) return;
          setSnapshot(fresh);
          setOffline(false);
        } catch {
          if (alive.current) setOffline(true);
        }
      } while (again.current && alive.current);
    } finally {
      busy.current = false;
    }
  }, [enabled, session.id]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !teamLobbyRepo) return;
    void refresh();
    return teamLobbyRepo.watch(
      session.id,
      () => void refresh(),
      () => setOffline(true),
    );
  }, [enabled, session.id, refresh]);

  // Ведущий начал игру или вернул в лобби — своё положение могло измениться (опоздавший получил команду).
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, session.state.phase, refresh]);

  const setNoCaptain = useCallback((value: boolean) => {
    setSnapshot((s) => (s && s.me ? { ...s, me: { ...s.me, noCaptain: value } } : s));
  }, []);

  return { snapshot, offline, refresh, setNoCaptain };
}

/** «Я на связи» раз в 30 секунд, пока страница видна. */
export function useHeartbeat(sessionId: string, uid: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const touch = () => {
      if (document.visibilityState === "visible") void participantsRepo.touch(sessionId, uid).catch(() => undefined);
    };
    touch();
    const timer = window.setInterval(touch, HEARTBEAT_MS);
    document.addEventListener("visibilitychange", touch);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", touch);
    };
  }, [sessionId, uid, enabled]);
}

/** Галочка «Не хочу быть капитаном» (ТЗ 6.5): в лобби и во время игры, касается только будущих выборов капитана. */
export function NoCaptainToggle({
  session,
  uid,
  lobby,
  isCaptain,
}: {
  session: Session;
  uid: string;
  lobby: ManagedLobby;
  isCaptain: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const me = lobby.snapshot?.me;
  if (!me || !teamLobbyRepo) return null;
  const repo = teamLobbyRepo;
  const checked = me.noCaptain;

  async function toggle(value: boolean) {
    setBusy(true);
    setError(null);
    lobby.setNoCaptain(value);
    try {
      await repo.captainPreference(session.id, uid, value);
    } catch (problem) {
      lobby.setNoCaptain(!value);
      setError(lobbyPhoneError(problem));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lob-phone__nocap">
      <label className="choice">
        <input type="checkbox" checked={checked} disabled={busy} onChange={(e) => void toggle(e.target.checked)} />
        <span>Не хочу быть капитаном</span>
      </label>
      {checked && isCaptain && <p className="lob-note">Сейчас капитан — вы, им вы и останетесь. Галочка касается только следующих выборов капитана.</p>}
      {checked && !isCaptain && <p className="lob-note">Капитаном вас выберут, только если в команде больше некого.</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Лобби на телефоне: общая часть, своя команда и действия по режиму. */
export function TeamLobbyPhone({
  session,
  me,
  uid,
  lobby,
}: {
  session: Session;
  me: Participant;
  uid: string;
  lobby: ManagedLobby;
}) {
  const { snapshot, offline } = lobby;
  const formation = snapshot?.formation ?? session.teamFormation ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);

  if (!formation || !teamLobbyRepo) return null;
  if (!snapshot) {
    return (
      <div className="card card--center" role="status">
        <p className="eyebrow">Игра {formatSessionCode(session.code)}</p>
        <p>{offline ? "Нет связи — переподключаемся…" : "Загружаем команды…"}</p>
      </div>
    );
  }
  const repo = teamLobbyRepo;
  const phase = session.state.phase;
  const myTeamId = snapshot?.me?.teamId ?? null;
  const status = phoneLobbyStatus(formation, myTeamId, phase);
  const teams = snapshot?.teams ?? [];
  const myTeam = teams.find((t) => t.id === myTeamId) ?? null;
  const isCaptain = snapshot?.me?.isCaptain === true;
  const colorIndex = myTeamId ? session.leaderboard[myTeamId]?.colorIndex : undefined;

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await run();
      await lobby.refresh();
      return true;
    } catch (problem) {
      setError(lobbyPhoneError(problem));
      // Отказ по существу (места кончились, название заняли) — показываем свежий список.
      await lobby.refresh();
      return false;
    } finally {
      setBusy(null);
    }
  }

  const join = (teamId: string) => act(`join:${teamId}`, () => participantsRepo.joinAsPlayer(session.id, uid, me.name, teamId));
  const leave = () => act("leave", () => repo.leave(session.id, uid));

  return (
    <div className="lob-phone">
      <div className="card">
        <p className="eyebrow">Игра {formatSessionCode(session.code)}</p>
        <div className="lob-phone__me">
          <span className="lob-grow">
            <NameText name={me.name} />
          </span>
          <span className={`lob-phone__link${offline ? " is-off" : ""}`} role="status">
            {offline ? "⚠ нет связи — переподключаемся" : "● на связи"}
          </span>
        </div>
        <p className="lob-note">{formationPhrase(formation)}</p>
        <p className="lob-phone__state" role="status">
          {status === "team" ? (isCaptain ? "Вы капитан своей команды" : "Вы в команде") : "Вы пока без команды"}
        </p>
      </div>

      {status === "waitSplit" && (
        <div className="card card--center">
          <h1>{formation.mode === "randomCaptains" ? "Ведущий скоро выберет капитанов" : "Ведущий скоро разделит всех на команды"}</h1>
          <p>Не закрывайте страницу.</p>
        </div>
      )}
      {status === "afterSplit" && (
        <div className="card card--center">
          <h1>Команды уже собраны</h1>
          <p>Вы пока без команды — ведущий добавит вас.</p>
        </div>
      )}
      {status === "waitHost" && (
        <div className="card card--center">
          <h1>Ожидаем ведущего</h1>
          <p>Пока нет свободных мест. Оставайтесь на странице — ведущий вас увидит.</p>
        </div>
      )}

      {status === "team" && myTeam && (
        <section className="card lob-team lob-phone__own" style={{ "--team-color": teamColorVar(colorIndex) } as CSSProperties} aria-labelledby="own-team">
          <div className="lob-team__head">
            <h2 id="own-team" className="lob-grow">
              {colorIndex !== undefined && <span className="lob-phone__dot" aria-hidden="true" />}
              <NameText name={myTeam.name} />
            </h2>
            <span className="lob-team__seats">
              {myTeam.memberCount} / {formation.maxMembers}
            </span>
          </div>
          <ul className="lob-team__members">
            {(snapshot?.ownTeamMembers ?? []).map((m, i) => (
              <li key={`${m.name}-${i}`} className="lob-phone__member">
                <span className="lob-grow">
                  <NameText name={m.name} />
                </span>
                {m.isCaptain && <span className="lob-phone__badge">капитан</span>}
                {!m.online && <span className="lob-note">не на связи</span>}
              </li>
            ))}
          </ul>
          {phase === "lobby" && <p className="lob-note">Ждём, когда ведущий начнёт. Кто отвечает за команду — зависит от задания.</p>}
          {phase === "lobby" && isCaptain && !renaming && (
            <button type="button" className="btn btn--secondary btn--block" disabled={busy !== null} onClick={() => setRenaming(true)}>
              Изменить название или смайлик
            </button>
          )}
          {phase === "lobby" && isCaptain && renaming && (
            <TeamNameForm
              initial={myTeam.name}
              submitLabel="Сохранить"
              busy={busy === "rename"}
              onCancel={() => setRenaming(false)}
              onSubmit={async (name) => {
                if (await act("rename", () => repo.renameTeam(session.id, myTeam.id, name))) setRenaming(false);
              }}
            />
          )}
          {phase === "lobby" && canChooseTeam(formation) && (
            <button type="button" className="btn btn--secondary btn--block" disabled={busy !== null} onClick={() => void leave()}>
              {busy === "leave" ? "Выходим…" : "Покинуть команду"}
            </button>
          )}
        </section>
      )}

      {status === "choose" && (
        <section className="card" aria-labelledby="choose-team">
          <h2 id="choose-team">Выберите команду</h2>
          {canCreateTeam(formation, teams.length) ? (
            creating ? (
              <TeamNameForm
                initial=""
                submitLabel="Создать команду"
                busy={busy === "create"}
                onCancel={() => setCreating(false)}
                onSubmit={async (name) => {
                  if (await act("create", () => participantsRepo.createTeam(session.id, uid, name))) setCreating(false);
                }}
              />
            ) : (
              <button type="button" className="btn btn--block" disabled={busy !== null} onClick={() => setCreating(true)}>
                ＋ Создать команду (вы станете капитаном)
              </button>
            )
          ) : (
            <p className="lob-note">Новых команд создать нельзя: ведущий разрешил {formation.teamCount} {plural(formation.teamCount, "команду", "команды", "команд")}. Присоединитесь к одной из них.</p>
          )}
        </section>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {teams.length > 0 && (
        <section className="card" aria-labelledby="all-teams">
          <h2 id="all-teams">{status === "team" ? "Другие команды" : `Команды (${teams.length})`}</h2>
          <ul className="lob-phone__teams">
            {teams
              .filter((t) => t.id !== myTeamId)
              .map((t) => {
                const full = t.memberCount >= formation.maxMembers;
                return (
                  <li key={t.id} className="lob-phone__team">
                    <span className="lob-grow">
                      <span className="lob-phone__team-name">
                        <NameText name={t.name} />
                      </span>
                      <span className="lob-note">{t.captainName ? `капитан — ${t.captainName}` : "без капитана"}</span>
                    </span>
                    <span className="lob-team__seats" aria-label={`занято ${t.memberCount} из ${formation.maxMembers}`}>
                      {t.memberCount} / {formation.maxMembers}
                    </span>
                    {status === "choose" &&
                      (full ? (
                        <span className="lob-note">мест нет</span>
                      ) : (
                        <button type="button" className="btn lob-phone__join" disabled={busy !== null} onClick={() => void join(t.id)}>
                          {busy === `join:${t.id}` ? "…" : "Присоединиться"}
                        </button>
                      ))}
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      <div className="card">
        <NoCaptainToggle session={session} uid={uid} lobby={lobby} isCaptain={isCaptain} />
      </div>
    </div>
  );
}

/** Название команды со смайликом: создание и переименование капитаном. */
function TeamNameForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const start = splitEmoji(initial);
  const [name, setName] = useState(start.name);
  const [emoji, setEmoji] = useState<string | null>(() => start.emoji ?? randomEmoji());
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const plain = cleanName(name);
    if (!isValidName(plain)) {
      setError("Придумайте название команды.");
      return;
    }
    setError(null);
    void onSubmit(withEmoji(emoji, plain));
  }

  return (
    <form className="lob-phone__form" onSubmit={submit}>
      <label className="field">
        Название команды
        <input maxLength={NAME_MAX_LENGTH} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <EmojiPicker label="Смайлик команды" value={emoji} onChange={setEmoji} preview={name} previewLabel="Так увидят команду" />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Сохраняем…" : submitLabel}
        </button>
        <button type="button" className="btn btn--secondary" disabled={busy} onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}
