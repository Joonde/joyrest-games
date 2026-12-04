import { TeamSuggestionPanel } from "../components/live/TeamSuggestions";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { ClientLogo } from "../components/ClientLogo";
import { EveningTable } from "../mechanics/evening/views";
import { FinaleLinks, FinalePhone } from "../components/live/Finale";
import { Link, useParams } from "react-router-dom";
import { formatSessionCode } from "../core/code";
import { randomEmoji, splitEmoji, withEmoji } from "../core/emoji";
import { cleanName, isValidName, NAME_MAX_LENGTH } from "../core/names";
import { VPN_HINT } from "../core/texts";
import { snapshotContent } from "../core/games";
import { olderThanShow, staleAnswer } from "../core/session";
import { placeOf } from "../core/leaderboard";
import { compactBoard, pointsLabel } from "../core/results";
import type { StoryCardInput } from "../core/storyCard";
import {
  answersRepo,
  clock,
  dataBackend,
  errorCodeOf,
  isPermanentError,
  participantsRepo,
  retryBriefly,
  teamLobbyRepo,
  useGuestSignIn,
  useSessionByCode,
  withRetry,
  type OfflinePlayer,
  type Participant,
  type GameResult,
  type Session,
} from "../data";
import { PodiumPhone } from "../components/live/Podium";
import { NoCaptainToggle, TeamLobbyPhone, useHeartbeat, useManagedLobby, type ManagedLobby } from "../components/live/TeamLobbyPhone";
import { useWakeLock } from "../components/live/useWakeLock";
import { EmojiPicker } from "../components/EmojiPicker";
import { Logo } from "../components/Logo";
import { getMechanic } from "../mechanics/registry";
import type { PhoneRole } from "../mechanics/types";
import { PlaySkeleton } from "../components/Skeleton";
import { LoadFailed, Message, Pending } from "../components/Status";
import { teamColorVar, useTheme } from "../themes/registry";

const NAME_STORAGE_KEY = "joyrest.playerName";

function rememberedName(): string {
  try {
    return localStorage.getItem(NAME_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberName(name: string): void {
  try {
    localStorage.setItem(NAME_STORAGE_KEY, name);
  } catch {
    // Приватный режим браузера: имя просто не запомнится.
  }
}

export function Play() {
  const { code = "" } = useParams();
  const [auth, retryAuth] = useGuestSignIn();
  const [state, retry] = useSessionByCode(code, { enabled: auth.status === "ready" });

  if (auth.status === "error") return <LoadFailed onRetry={retryAuth} />;
  if (auth.status === "loading" || state.status === "loading") {
    return (
      <Pending
        skeleton={<PlaySkeleton />}
        label="Подключаемся к игре"
      />
    );
  }
  if (state.status === "notFound") {
    return (
      <Message title="Игра не найдена">
        <p>Проверьте код {formatSessionCode(code)} на экране зала.</p>
        <Link className="btn btn--block" to="/j">
          Ввести код заново
        </Link>
        <p className="muted">Если игра уже закончилась — спасибо, что были с нами!</p>
        <FinaleLinks />
      </Message>
    );
  }
  if (state.status === "error") return <LoadFailed onRetry={retry}>{state.message}</LoadFailed>;
  return <PlayerScreen session={state.session} uid={auth.uid} />;
}

function PlayerScreen({ session, uid }: { session: Session; uid: string }) {
  const [me, setMe] = useState<Participant | null | undefined>(undefined);
  const [team, setTeam] = useState<Participant | null>(null);
  useTheme(session.themeId, session.branding);
  // Управляемое командное лобби (ТЗ, часть 1в): своя команда и капитанство — из снимка лобби этого телефона.
  const managed = session.playMode === "teams" && session.teamFormation != null && teamLobbyRepo !== null;
  const lobby = useManagedLobby(session, managed && Boolean(me));

  const reload = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      // Медленная сеть — не повод показать форму входа тому, кто уже в игре: ждём ответа.
      const participant = await withRetry(() => participantsRepo.getMine(session.id, uid), isCancelled);
      let found: Participant | null = null;
      if (participant?.teamId) {
        const teamId = participant.teamId;
        const teams = await withRetry(() => participantsRepo.listTeams(session.id), isCancelled);
        found = teams.find((t) => t.id === teamId) ?? null;
      }
      if (isCancelled()) return;
      setTeam(found);
      setMe(participant);
    },
    [session.id, uid],
  );

  useEffect(() => {
    let cancelled = false;
    reload(() => cancelled).catch(() => !cancelled && setMe(null));
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // Своё положение в лобби изменилось (создал команду, ведущий разделил или перевёл, опоздавшему нашлось место) —
  // перечитываем себя; и наоборот: после входа или смены команды — свежий снимок лобби.
  const myTeamKey = me ? (me.teamId ?? "none") : "";
  const { refresh } = lobby;
  useEffect(() => {
    if (managed && myTeamKey !== "") void refresh();
  }, [managed, myTeamKey, refresh]);
  const lobbyKey = lobby.snapshot ? (lobby.snapshot.me ? (lobby.snapshot.me.teamId ?? "none") : "gone") : "";
  useEffect(() => {
    if (managed && myTeamKey !== "" && lobbyKey !== "" && lobbyKey !== myTeamKey) void reload().catch(() => undefined);
  }, [managed, myTeamKey, lobbyKey, reload]);

  if (me === undefined) return <Pending skeleton={<PlaySkeleton />} label="Проверяем, играли ли вы уже" />;

  const finished = session.state.phase === "finished";
  if (managed && me && !finished && (session.state.phase === "lobby" || !me.teamId || !team)) {
    return <ManagedLobbyPage session={session} me={me} uid={uid} lobby={lobby} />;
  }

  // В режиме команд телефон без команды (или команду убрал ведущий) выбирает команду заново.
  if (!me || (session.playMode === "teams" && (!me.teamId || !team))) {
    if (finished) {
      return (
        <Message title="Игра уже завершена">
          <p>Спасибо, что были с нами!</p>
          <FinaleLinks />
        </Message>
      );
    }
    return <JoinForm session={session} uid={uid} managed={managed} initialName={me?.name ?? rememberedName()} onJoined={reload} />;
  }

  return (
    <InGame
      session={session}
      me={me}
      team={team}
      uid={uid}
      onRejoin={() => setMe(null)}
      lobby={managed ? lobby : null}
    />
  );
}

/** Лобби управляемого режима на телефоне: «я на связи» идёт и у гостя без команды — иначе «Случайно» его пропустит. */
function ManagedLobbyPage({ session, me, uid, lobby }: { session: Session; me: Participant; uid: string; lobby: ManagedLobby }) {
  useHeartbeat(session.id, uid, true);
  useWakeLock(true);
  return (
    <main className="page page--play">
      <header className="play-head">
        <Logo kind="monogram" className="logo--mark" title="JoyRest" />
        <ClientLogo branding={session.branding} className="client-logo--head" />
      </header>
      <TeamLobbyPhone session={session} me={me} uid={uid} lobby={lobby} />
    </main>
  );
}

function JoinForm({
  session,
  uid,
  managed,
  initialName,
  onJoined,
}: {
  session: Session;
  uid: string;
  /** Управляемое лобби: здесь только имя, команду гость выбирает уже в лобби (или её даст ведущий). */
  managed: boolean;
  initialName: string;
  onJoined: () => Promise<void>;
}) {
  const teamsMode = session.playMode === "teams";
  const pickTeam = teamsMode && !managed;
  // Смайлик к имени: прежний (повторный вход) или случайный — в зале разнообразно.
  const remembered = splitEmoji(initialName);
  const [name, setName] = useState(remembered.name);
  const [emoji, setEmoji] = useState<string | null>(() => remembered.emoji ?? randomEmoji());
  const [teamEmoji, setTeamEmoji] = useState<string | null>(() => randomEmoji());
  const [teams, setTeams] = useState<Participant[]>([]);
  // Команду гость выбирает сам (решение владельца 12 октября 2026): заранее не выбрано ничего — одним касанием
  // «Играть» в чужую команду не попасть. Команд ещё нет — сразу «Новая команда».
  const [teamId, setTeamId] = useState<string>("");
  const [teamName, setTeamName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState<OfflinePlayer[]>([]);
  const [claiming, setClaiming] = useState<OfflinePlayer | null>(null);

  // Кто сейчас не на связи: гость с новым телефоном выбирает себя и продолжает с теми же очками.
  useEffect(() => {
    let cancelled = false;
    participantsRepo.listOffline?.(session.id)
      .then((list) => !cancelled && setOffline(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [session.id]);

  async function claim(player: OfflinePlayer) {
    if (!participantsRepo.claim) return;
    setBusy(true);
    setError(null);
    try {
      await participantsRepo.claim(session.id, player.pid);
      rememberName(player.name);
      // Телефон стал этим игроком: начинаем с чистого листа уже под его именем.
      window.location.reload();
    } catch (problem) {
      const code = errorCodeOf(problem);
      const otherGame = typeof problem === "object" && problem !== null && "reason" in problem && problem.reason === "other-game";
      setError(
        otherGame
          ? "Этот игрок или этот телефон сейчас в другой игре — войдите как новый игрок."
          : code === "failed-precondition"
          ? "Этот игрок снова на связи — войти за него нельзя."
          : code === "already-exists"
            ? "С этого телефона уже играет другой игрок."
            : "Не получилось. Проверьте интернет и попробуйте снова.",
      );
      setClaiming(null);
      setBusy(false);
    }
  }

  const loadTeams = useCallback(() => {
    if (!pickTeam) return;
    participantsRepo
      .listTeams(session.id)
      .then((list) => {
        setTeams(list);
        setTeamId((current) => (current === "" && list.length === 0 ? "new" : current));
      })
      .catch(() => setError("Не удалось загрузить команды."));
  }, [session.id, pickTeam]);

  useEffect(loadTeams, [loadTeams]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const plainPlayer = cleanName(name);
    // В режиме команд смайлик — у команды, имя игрока без него.
    const cleanPlayer = teamsMode ? plainPlayer : withEmoji(emoji, plainPlayer);
    if (!isValidName(plainPlayer)) {
      setError("Напишите своё имя.");
      return;
    }
    const plainTeam = cleanName(teamName);
    const cleanTeam = withEmoji(teamEmoji, plainTeam);
    if (pickTeam && teamId === "") {
      setError("Выберите свою команду или создайте новую.");
      return;
    }
    if (pickTeam && teamId === "new" && !isValidName(plainTeam)) {
      setError("Придумайте название команды.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let joinTeamId: string | null = null;
      if (pickTeam) {
        joinTeamId = teamId === "new" ? await createOrFindTeam(session.id, uid, cleanTeam) : teamId;
      }
      await participantsRepo.joinAsPlayer(session.id, uid, cleanPlayer, joinTeamId);
      rememberName(cleanPlayer);
      await onJoined();
    } catch {
      setError("Не получилось войти. Проверьте интернет и попробуйте снова.");
      setBusy(false);
    }
  }

  return (
    <main className="page page--center">
      <ClientLogo branding={session.branding} className="client-logo--form" />
      <Logo kind="full" className={session.branding?.logo ? "logo--form logo--form-small" : "logo--form"} />
      {offline.length > 0 && (
        <section className="card" aria-labelledby="rejoin-title">
          <h2 id="rejoin-title">Вы уже играли?</h2>
          <p className="muted small">Сел телефон или открыли игру в другом браузере — выберите себя и продолжайте с теми же очками.</p>
          <ul className="list rejoin-list">
            {offline.map((p) => (
              <li key={p.pid}>
                <span className="stack--none">
                  <span>{p.name}</span>
                  {p.team && <span className="muted small">команда {p.team}</span>}
                </span>
                {claiming?.pid === p.pid ? (
                  <button type="button" className="btn" disabled={busy} onClick={() => void claim(p)}>
                    {busy ? "Входим…" : "Да, это я"}
                  </button>
                ) : (
                  <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => setClaiming(p)}>
                    Это я
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <form className="card" onSubmit={onSubmit}>
        <p className="eyebrow">Игра {formatSessionCode(session.code)}</p>
        <h1>Как вас зовут?</h1>
        <p className="muted small">{VPN_HINT}</p>
        <label className="field">
          Имя
          <input
            autoComplete="given-name"
            maxLength={NAME_MAX_LENGTH}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!teamsMode && <EmojiPicker label="Смайлик к имени" value={emoji} onChange={setEmoji} preview={name} previewLabel="Так вас увидят" />}

        {pickTeam && (
          <fieldset>
            <legend>Команда</legend>
            {teams.map((t) => (
              <label key={t.id} className="choice">
                <input type="radio" name="team" checked={teamId === t.id} onChange={() => setTeamId(t.id)} />
                <span>{t.name}</span>
              </label>
            ))}
            <label className="choice">
              <input type="radio" name="team" checked={teamId === "new"} onChange={() => setTeamId("new")} />
              <span>Новая команда (вы станете капитаном)</span>
            </label>
            {teamId === "new" && (
              <label className="field">
                Название команды
                <input maxLength={NAME_MAX_LENGTH} value={teamName} onChange={(e) => setTeamName(e.target.value)} />
              </label>
            )}
            {teamId === "new" && (
              <EmojiPicker label="Смайлик команды" value={teamEmoji} onChange={setTeamEmoji} preview={teamName} previewLabel="Так увидят команду" />
            )}
            <button type="button" className="btn btn--secondary" onClick={loadTeams}>
              Обновить список команд
            </button>
          </fieldset>
        )}

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {pickTeam && teamId === "" && <p className="muted small">Коснитесь своей команды или «Новая команда».</p>}
        <button className="btn btn--block" type="submit" disabled={busy || (pickTeam && teamId === "")}>
          {busy ? "Входим…" : "Играть"}
        </button>
        <p className="muted small">
          Имя видно на экране зала и хранится до 30 дней. Нажимая «Играть», вы соглашаетесь с{" "}
          <a href="/privacy.html" target="_blank" rel="noopener">политикой обработки данных</a>.
        </p>
      </form>
    </main>
  );
}

const ANSWER_KEY = "joyrest.answer";
/** Как часто телефон гостя сообщает «я на связи». */
const HEARTBEAT_MS = 30_000;

/**
 * Своя команда: создать, а если сервер ответил «уже есть» (повтор после обрыва связи или вторая
 * попытка) — найти команду, где этот телефон капитан.
 */
async function createOrFindTeam(sessionId: string, uid: string, name: string): Promise<string> {
  try {
    return await participantsRepo.createTeam(sessionId, uid, name);
  } catch (error) {
    if (errorCodeOf(error) !== "already-exists") throw error;
    const own = (await participantsRepo.listTeams(sessionId)).find((t) => t.captainUid === uid);
    if (!own) throw error;
    return own.id;
  }
}

/**
 * Попытка ответа: шаг и время показа вопроса. «Назад» с вопроса и новый показ дают новую попытку —
 * телефон снова даёт ответить (старый ответ сервер уже удалил).
 */
function answerSlot(session: Session, personal = false): string {
  const { state } = session;
  // Мероприятие из блоков: у каждого блока шаги с нуля — ответ прошлого блока не считается ответом нового.
  const block = session.program && session.program.index > 0 ? `b${session.program.index}.` : "";
  return `${block}${state.step}.${state.startedAt ?? 0}${personal ? ".me" : ""}`;
}

/**
 * Текст, если ответ не принят. Телефон больше не этот игрок (за него вошли с другого телефона — «Вы уже играли?»):
 * объясняем, а не просим нажать ещё раз (паспорт общей части, Н-13).
 */
function answerFailText(problem: unknown, permanent: string, network: string): string {
  const code = errorCodeOf(problem);
  if (code === "unauthenticated") return "Ответ не принят: похоже, за вас вошли с другого телефона. Обновите страницу и войдите снова.";
  return isPermanentError(problem) ? permanent : network;
}

/** Ответ на шаг запоминается на телефоне: после перезагрузки гость видит, что ответил. */
function rememberedAnswer(sessionId: string, slot: string): { value: unknown } | null {
  try {
    const raw = localStorage.getItem(`${ANSWER_KEY}.${sessionId}.${slot}`);
    return raw === null ? null : { value: JSON.parse(raw) as unknown };
  } catch {
    return null;
  }
}

function rememberAnswer(sessionId: string, slot: string, value: unknown): void {
  try {
    // Ответы прошлых игр больше не нужны.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(`${ANSWER_KEY}.`) && !key.startsWith(`${ANSWER_KEY}.${sessionId}.`)) localStorage.removeItem(key);
    }
    localStorage.setItem(`${ANSWER_KEY}.${sessionId}.${slot}`, JSON.stringify(value));
  } catch {
    // Приватный режим: ответ узнаем у сервера.
  }
}

/**
 * Ответ на текущий шаг: с телефона, а если его нет — с сервера (после перезагрузки, у участника команды).
 * `recheck` — непустой ключ: спросить сервер ещё раз, даже если уже спрашивали на этом шаге (ответ не дошёл до
 * телефона, а мог дойти до сервера — сверяемся, когда приём ответов закрыт).
 */
function useMyAnswer(session: Session, pid: string, ask: boolean, personal = false, recheck = "") {
  const { step } = session.state;
  const slot = answerSlot(session, personal);
  const [answer, setAnswer] = useState<{ slot: string; value: { value: unknown } | null } | null>(null);
  // Состояние на момент ответа сервера: запрос идёт долго, вопрос за это время могли открыть заново.
  const stateRef = useRef(session.state);
  stateRef.current = session.state;

  useEffect(() => {
    const local = rememberedAnswer(session.id, slot);
    if (local) {
      setAnswer({ slot, value: local });
      return;
    }
    setAnswer(null);
    if (!ask && !recheck) {
      setAnswer({ slot, value: null });
      return;
    }
    let cancelled = false;
    withRetry(() => answersRepo.getOwn(session.id, step, pid), () => cancelled)
      .then((found) => {
        if (cancelled) return;
        // Запись старше нынешнего показа вопроса (ставка аукциона до «Ставки сделаны», ответ до «Назад») — не ответ
        // на этот показ: сервер заменит её новым ответом, поэтому телефон не блокирует кнопки (паспорт квиза, К-Н-1).
        const fresh = found && !staleAnswer(stateRef.current, found.submittedAt);
        setAnswer({ slot, value: found && fresh ? { value: found.value } : null });
      })
      .catch(() => !cancelled && setAnswer({ slot, value: null }));
    return () => {
      cancelled = true;
    };
  }, [session.id, step, slot, pid, ask, recheck]);

  const current = answer?.slot === slot ? answer.value : undefined;
  return [current, (value: unknown) => setAnswer({ slot, value: { value } }), () => setAnswer({ slot, value: null })] as const;
}

function InGame({
  session,
  me,
  team,
  uid,
  onRejoin,
  lobby,
}: {
  session: Session;
  me: Participant;
  team: Participant | null;
  uid: string;
  onRejoin: () => void;
  /** Управляемое лобби: капитанство из своего снимка, пока пульт не записал его в таблицу; галочка капитана. */
  lobby: ManagedLobby | null;
}) {
  const teams = session.playMode === "teams";
  const pid = teams ? (me.teamId ?? me.id) : me.id;
  // Свой сервер: часы телефона сверяем один раз (бесплатно) — иначе спешащие часы закрывают ответ раньше.
  useEffect(() => {
    if (dataBackend() === "server") void clock.sync().catch(() => 0);
  }, []);
  const entry = session.leaderboard[pid];
  // Капитана телефоны узнают из таблицы лидеров (её пульт держит в актуальном виде).
  const lobbyCaptain = lobby?.snapshot?.me?.isCaptain ? uid : null;
  const captainUid = teams ? (entry?.captainUid ?? lobbyCaptain ?? team?.captainUid ?? "") : uid;
  const role: PhoneRole = !teams ? "player" : captainUid === uid ? "captain" : "member";
  const { phase, stage } = session.state;
  const mechanic = getMechanic(session.mechanic);
  const content = useMemo(
    () => (mechanic ? mechanic.parse(snapshotContent(session.gameSnapshot)) : null),
    [mechanic, session.gameSnapshot],
  );
  // С сервера ответ спрашиваем только в двух случаях: телефон открыли заново посреди шага
  // (ответ мог уйти до перезагрузки) и участник команды при показе ответа (отвечал капитан).
  const firstStep = useRef(session.state.step);
  // Показ, на котором телефон открыли (null — открыли в лобби или на заставке, до показа). Телефон, открытый до
  // показа вопроса, сервер о своём ответе не спрашивает: ответить он мог только с этого телефона, а кнопки иначе
  // ждали бы ответа сервера на медленной сети (паспорт общей части, Н-7).
  const openedSlot = useRef(phase === "playing" && stage !== "ready" ? answerSlot(session) : null);
  const openedPersonal = useRef(phase === "playing" && stage !== "ready" ? answerSlot(session, true) : null);
  const ask =
    (openedSlot.current !== null && answerSlot(session) === openedSlot.current) ||
    (role === "member" && (stage === "reveal" || stage === "board"));
  // Ответ не дошёл из-за сети (ревью 29 октября 2026): телефон его забыл и снова даёт ответить. Если запрос всё же
  // дошёл до сервера, а гость больше не нажал, — когда приём ответов закрыт, спрашиваем сервер, чтобы не показать
  // «Ответа не было» при начисленных очках.
  // Телефон открыли посреди открытого вопроса, и ответа на нём не запомнено: запрос мог ещё быть в пути, когда
  // страница перезагрузилась, — такой шаг тоже перепроверяем при закрытии приёма.
  const [unsure, setUnsure] = useState<string | null>(() =>
    phase === "playing" && stage === "question" && !rememberedAnswer(session.id, answerSlot(session)) ? answerSlot(session) : null,
  );
  const slotNow = answerSlot(session);
  const closed = stage !== "question" && stage !== "ready";
  // Ключ перепроверки меняется ровно в момент закрытия приёма: на первом шаге после входа сервер уже спрашивали
  // (ответа тогда ещё не было) — без нового ключа телефон не спросил бы снова (нашла проверка в браузере).
  // Участник команды на шаге, где телефон открыли (для вошедших в лобби это первый вопрос): сервер уже спрашивали, когда
  // капитан ещё не ответил, — при показе ответа спрашиваем ещё раз, иначе участник видел бы «Ответа не было».
  const memberCheck = role === "member" && session.state.step === firstStep.current;
  const recheck = phase === "playing" && closed && (unsure === slotNow || memberCheck) ? `${slotNow}:closed` : "";
  const [myAnswer, setMyAnswer, clearMyAnswer] = useMyAnswer(session, pid, phase === "playing" && ask, false, recheck);
  // Ответ на сервере уходит после паузы и повторов: шаг мог смениться — старый ответ не трогает новый шаг.
  const slotRef = useRef(slotNow);
  slotRef.current = slotNow;
  const personalSlotRef = useRef(answerSlot(session, true));
  personalSlotRef.current = answerSlot(session, true);
  // Режим команд: свой ответ телефона (подсказка капитана, голос участника) — по своему игроку.
  // Личный ответ не дошёл — так же сверяемся с сервером, когда приём закрыт.
  const [unsurePersonal, setUnsurePersonal] = useState<string | null>(null);
  const personalNow = answerSlot(session, true);
  const recheckPersonal = phase === "playing" && unsurePersonal === personalNow && closed ? `${personalNow}:closed` : "";
  const [myPersonal, setMyPersonal, clearMyPersonal] = useMyAnswer(session, me.id, teams && phase === "playing" && openedPersonal.current !== null && personalNow === openedPersonal.current, true, recheckPersonal);
  const [personalSending, setPersonalSending] = useState(false);
  const [sending, setSending] = useState(false);
  const [suggestedText, setSuggestedText] = useState<{ text: string; key: string }>();
  const [error, setError] = useState<string | null>(null);
  useWakeLock(phase !== "finished");
  // Ведущий добавил время или открыл новый шаг — прежнее «время вышло» больше не верно.
  useEffect(() => {
    setError(null);
  }, [session.state.timeLimit, session.state.step, session.state.stage]);

  // Ведущий убрал гостя: запись была в таблице и пропала.
  const seen = useRef(false);
  if (entry) seen.current = true;
  const removed = seen.current && !entry && phase !== "finished";

  // Капитан раз в 30 секунд сообщает «я на связи»; пропадёт — капитаном станет следующий.
  useEffect(() => {
    // Все телефоны сообщают «я на связи»: пульт видит, кто отвалился, а за отключившегося можно войти.
    if (phase === "finished") return;
    const touch = () => {
      if (document.visibilityState === "visible") void participantsRepo.touch(session.id, uid).catch(() => undefined);
    };
    touch();
    const timer = window.setInterval(touch, HEARTBEAT_MS);
    document.addEventListener("visibilitychange", touch);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", touch);
    };
  }, [phase, session.id, uid]);

  async function answer(value: unknown) {
    const step = session.state.step;
    const slot = answerSlot(session);
    setSending(true);
    setError(null);
    // На телефоне ответ запоминается только после подтверждения сервера (паспорт общей части, Н-2): раньше он
    // запоминался сразу, и если страница перезагружалась, пока запрос шёл, телефон показывал «Ответ принят» и
    // «Верно!» за ответ, которого на сервере нет. После перезагрузки посреди шага телефон спрашивает сервер сам.
    // Прежний ответ этого шага (его меняют на шагах с изменяемым ответом) забываем сразу: пока новый в пути,
    // перезагрузка не должна показать старый.
    forgetAnswer(session.id, slot);
    setMyAnswer(value);
    try {
      const result = await retryBriefly(() => answersRepo.submit(session.id, step, pid, uid, value), undefined, undefined, () => slotRef.current === slot);
      if (result === "sent") rememberAnswer(session.id, slot, value);
      if (result === "rejected") {
        // Ответ уже есть (повторное нажатие) или время вышло: узнаём, что записано на сервере.
        // `undefined` — узнать не удалось (сеть): не говорим «время вышло», а сверимся ещё раз, когда приём закроется (Н-11).
        const saved = await answersRepo.getOwn(session.id, step, pid).catch(() => undefined);
        if (slotRef.current !== slot) return;
        if (saved === undefined) {
          forgetAnswer(session.id, slot);
          clearMyAnswer();
          setUnsure(slot);
          setError("Не удалось проверить ответ. Время ещё идёт — нажмите ещё раз; вышло — проверим, когда ведущий покажет ответ.");
          return;
        }
        // Запись с прошлого показа (ставка аукциона, ответ до «Назад») — не ответ на этот показ: не пишем «Ответ принят».
        if (saved && !olderThanShow(session.state, saved.submittedAt)) {
          rememberAnswer(session.id, slot, saved.value);
          setMyAnswer(saved.value);
        } else {
          forgetAnswer(session.id, slot);
          // Ответа на сервере нет — кнопки снова доступны (ведущий может дать «+10 секунд»).
          clearMyAnswer();
          setError(session.state.timeLimit === null ? "Не успели: ведущий уже показал ответ." : "Ответ не принят: время вышло.");
        }
      }
    } catch (problem) {
      // Раньше ответ оставался на телефоне, кнопки — заблокированы, а после «Показать ответ» телефон писал
      // «Верно!» без очков. Теперь ответ забываем и снова даём ответить.
      forgetAnswer(session.id, slot);
      if (slotRef.current !== slot) return;
      clearMyAnswer();
      setUnsure(slot);
      setError(answerFailText(problem, "Ответ не принят — нажмите ещё раз.", "Ответ не дошёл — проверьте интернет и нажмите ещё раз."));
    } finally {
      setSending(false);
    }
  }

  async function sendPersonal(value: unknown) {
    const step = session.state.step;
    const slot = answerSlot(session, true);
    setPersonalSending(true);
    setError(null);
    // Как и ответ за команду: запоминаем на телефоне только подтверждённое сервером, прежний — забываем сразу.
    forgetAnswer(session.id, slot);
    setMyPersonal(value);
    try {
      const result = await retryBriefly(() => answersRepo.submit(session.id, step, me.id, uid, value), undefined, undefined, () => personalSlotRef.current === slot);
      if (result === "sent") rememberAnswer(session.id, slot, value);
      if (result === "rejected") {
        const saved = await answersRepo.getOwn(session.id, step, me.id).catch(() => undefined);
        if (personalSlotRef.current !== slot) return;
        if (saved === undefined) {
          forgetAnswer(session.id, slot);
          clearMyPersonal();
          setUnsurePersonal(slot);
          setError("Не удалось проверить — проверьте интернет и нажмите ещё раз.");
          return;
        }
        if (saved && !olderThanShow(session.state, saved.submittedAt)) {
          rememberAnswer(session.id, slot, saved.value);
          setMyPersonal(saved.value);
        } else {
          forgetAnswer(session.id, slot);
          clearMyPersonal();
          setError("Не принято: вопрос уже закрыт.");
        }
      }
    } catch (problem) {
      forgetAnswer(session.id, slot);
      if (personalSlotRef.current !== slot) return;
      clearMyPersonal();
      setUnsurePersonal(slot);
      setError(answerFailText(problem, "Не принято — нажмите ещё раз.", "Не дошло — проверьте интернет и нажмите ещё раз."));
    } finally {
      setPersonalSending(false);
    }
  }

  const teamColor = me.teamId ? session.leaderboard[me.teamId]?.colorIndex : undefined;
  const name = teams ? me.name : (entry?.name ?? me.name);
  const PlayerView = mechanic?.PlayerView;

  if (removed) {
    return (
      <Message title="Вас нет в списке игроков">
        <p>Ведущий убрал вас из игры. Если это ошибка — войдите снова.</p>
        <div className="actions">
          <button type="button" className="btn btn--block" onClick={onRejoin}>
            Войти снова
          </button>
        </div>
      </Message>
    );
  }

  // Самостоятельная игра («Олимп»): свой телефон на всех этапах — лобби, игра, награждение, финал.
  // «Бубликатор» после игры — как остальные игры: итог и дела по шагам (`FinalCard`), а не свой телефон.
  const ownFinale = Boolean(mechanic?.standalone?.finale) && phase === "finished";
  if (mechanic?.standalone && PlayerView && content !== null && !ownFinale) {
    return (
      <main className="page--standalone">
        <PlayerView session={session} content={content} participant={me} pid={pid} role={role} myAnswer={myAnswer} sending={sending} onAnswer={(value) => void answer(value)} />
        {error && (
          <p className="error standalone-error" role="alert">
            {error}
          </p>
        )}
      </main>
    );
  }

  return (
    <main className="page page--play">
      <header className="play-head">
        <Logo kind="monogram" className="logo--mark" title="JoyRest" />
        <ClientLogo branding={session.branding} className="client-logo--head" />
        <div className="play-head__who">
          <span className="play-head__name">{name}</span>
          {team && (
            <span className="team-badge team-badge--small" style={{ "--team-color": teamColorVar(teamColor) } as CSSProperties}>
              {entry?.name ?? team.name}
              {role === "captain" ? " · капитан" : ""}
            </span>
          )}
        </div>
      </header>

      {phase === "lobby" && (
        <div className="card card--center">
          <p className="eyebrow">Игра {formatSessionCode(session.code)}</p>
          <h1>Вы в игре!</h1>
          <p>Ждём, когда ведущий начнёт.</p>
          {role === "captain" && <p className="muted">Вы капитан: отвечать за команду будете вы.</p>}
          {role === "member" && <p className="muted">Отвечает капитан, вопросы увидите и вы.</p>}
        </div>
      )}

      {phase === "playing" && session.state.stage === "podium" && (
        <div className="card">
          <PodiumPhone session={session} pid={pid} />
        </div>
      )}

      {phase === "playing" && session.state.stage !== "podium" && PlayerView && content !== null && (
        <div className="card">
          {session.program?.at === "block" && (
            <p className="eyebrow">
              Блок {session.program.index + 1} из {session.program.blocks.length} · {session.program.blocks[session.program.index]?.title}
            </p>
          )}
          <PlayerView
            key={session.program ? `${session.program.at}-${session.program.index}` : "game"}
            session={session}
            content={content}
            participant={me}
            pid={pid}
            role={role}
            myAnswer={myAnswer}
            sending={sending}
            onAnswer={(value) => void answer(value)}
            suggestedText={suggestedText?.key === slotNow ? suggestedText : undefined}
            personal={teams ? { value: myPersonal, sending: personalSending, send: (value) => void sendPersonal(value) } : undefined}
          />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}

      {lobby && teams && <TeamSuggestionPanel session={session} teamId={pid} isCaptain={role === "captain"}
        onText={(text) => setSuggestedText({ text, key: slotNow })} />}

      {phase === "finished" && <FinalCard session={session} pid={pid} />}

      {lobby && phase === "playing" && (
        <div className="card">
          <NoCaptainToggle session={session} uid={uid} lobby={lobby} isCaptain={role === "captain"} />
        </div>
      )}
    </main>
  );
}

function forgetAnswer(sessionId: string, slot: string): void {
  try {
    localStorage.removeItem(`${ANSWER_KEY}.${sessionId}.${slot}`);
  } catch {
    // Нечего забывать.
  }
}

/** Итог и дела гостя после игры (экспорт — и для стенда телефона после игры). */
export function FinalCard({ session, pid }: { session: Session; pid: string }) {
  const place = placeOf(session.leaderboard, pid);
  const own = session.leaderboard[pid];
  // Команда в группе (влита в экипаж «Бубликатора») — имя и место экипажа: «голова» группы (решение владельца 13 ноября 2026).
  const entry = own?.group !== undefined && own.group !== pid ? (session.leaderboard[own.group] ?? own) : own;
  // Карточка для сторис — у каждого своя: имя, место, игра и дата (рисует телефон, `StoryCard.tsx`).
  const story = useMemo(() => {
    if (!place || !entry) return null;
    const result: GameResult = {
      id: session.id,
      hostId: session.hostId,
      code: session.code,
      gameTitle: session.gameTitle,
      mechanic: session.mechanic,
      themeId: session.themeId,
      playMode: session.playMode,
      playedAt: session.createdAt,
      participantsCount: 0,
      board: compactBoard(session.leaderboard),
    };
    const input: StoryCardInput = {
      name: entry.name,
      teams: session.playMode === "teams",
      place: place.place,
      total: place.total,
      gameTitle: session.gameTitle,
      formatTitle: session.program ? null : getMechanic(session.mechanic)?.title ?? null,
      mechanic: session.program ? null : session.mechanic,
      playedAt: session.createdAt,
    };
    return { input, result };
  }, [session.id, session.hostId, session.code, session.gameTitle, session.mechanic, session.themeId, session.playMode, session.createdAt, session.leaderboard, session.program, place, entry]);
  const resultsLink = (
    <Link to={`/results/${session.id}`} state={{ back: `${location.pathname}${location.search}` }}>
      итоги игры →
    </Link>
  );
  return (
    <div className="card card--center">
      <p className="eyebrow">Игра завершена</p>
      {place && entry ? (
        // Итог — коротко, одной строкой с цифрой места: ниже ждут дела по шагам (решение владельца 31 октября 2026).
        <div className="final-head">
          <span className="final-head__place" aria-hidden>
            {place.place}
          </span>
          <div className="final-head__text">
            <p className="final-head__title">{place.place === 1 ? "Поздравляем с победой! 🏆" : (place.place === 2 && place.total >= 3) || (place.place === 3 && place.total >= 4) ? "Вы в призёрах! 🎉" : "Спасибо за игру!"}</p>
            <p className="final-head__meta">
              {place.place} место из {place.total} · {pointsLabel(entry.score)} · {resultsLink}
            </p>
          </div>
        </div>
      ) : (
        <>
          <p>Спасибо, что были с нами!</p>
          <p className="small">{resultsLink}</p>
        </>
      )}
      {session.program && <EveningTable program={session.program} board={session.leaderboard} limit={5} me={pid} />}
      <FinalePhone sessionId={session.id} story={story} />
    </div>
  );
}
