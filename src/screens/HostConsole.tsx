import { HostTeamSuggestions } from "../components/live/TeamSuggestions";
import { PeekCard } from "../components/live/PeekCard";
import { DeckStepper } from "../components/live/Decks";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { formatSessionCode } from "../core/code";
import { snapshotContent } from "../core/games";
import { EVENING_MECHANIC } from "../core/program";
import { captainChanges, leaderboardAdditions, rankedLeaderboard } from "../core/leaderboard";
import { cleanName, isValidName, NAME_MAX_LENGTH } from "../core/names";
import { olderThanShow, startState } from "../core/session";
import { isOnline } from "../core/presence";
import { awardNow, canAwardNow, hasPodium } from "../core/podium";
import { presentationDone, teamOrder, teamsReveal } from "../core/teams";
import {
  edition,
  answersRepo,
  errorCodeOf,
  clock,
  participantsRepo,
  permissions,
  sessionsRepo,
  teamLobbyRepo,
  useSessionByCode,
  type Answer,
  type AuthUser,
  type LeaderboardEntry,
  type Participant,
  type Session,
  type SessionChange,
  type TeamsReveal,
} from "../data";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { HostGate } from "../components/HostGate";
import { ActionMenu, type MenuAction } from "../components/Menu";
import { QrCode } from "../components/QrCode";
import { VPN_HINT } from "../core/texts";
import { ConsoleSkeleton } from "../components/Skeleton";
import { LoadFailed, Message, Pending } from "../components/Status";
import { Toast, useToast } from "../components/Toast";
import { screenStatusLabel, useScreenStatus } from "../components/live/screenStatus";
import { SoundPad } from "../components/live/SoundPad";
import { AddTimeButton } from "../components/live/AddTimeButton";
import { useWakeLock } from "../components/live/useWakeLock";
import { useServerNow } from "../components/live/useServerNow";
import { HardwarePanel } from "../components/live/HardwarePanel";
import { elapsedClock } from "../core/eventTime";
import { SlidesPanel, slideId } from "../components/live/SlidesPanel";
import { joinSlide, thanksSlide } from "../core/slides";
import { EventPhotosCard } from "../components/live/EventPhotos";
import { HeldPrompt } from "./studio/HeldPrompt";
import { TechBreak, useTechBreakAutoEnd } from "../components/live/TechBreak";
import { drawSlide, drawWinner } from "../core/draw";
import { MusicPanel } from "../components/music/MusicPanel";
import { TopBar } from "../components/TopBar";
import { joinHost, playUrl, playUrlHint } from "../components/links";
import { Icon, type IconName } from "../components/Icon";
import { NameText } from "../components/NameText";
import { finaleSlides, getMechanic } from "../mechanics/registry";
import type { SessionControl } from "../mechanics/types";
import { teamColorVar, useTheme } from "../themes/registry";
import { TeamFormationCard, teamLobbyError, useLobbyFormation, useRemovedTeamsCleanup } from "../components/live/TeamFormationCard";
import { lobbyRoster, plural, startBlockers } from "../core/teamFormation";

/** Счётчик ответов на экране обновляется не чаще раза в 2 секунды: экономим записи и чтения. */
const ANSWERED_THROTTLE_MS = 2000;
/** Как часто пульт проверяет, на связи ли капитаны команд. */
const CAPTAIN_CHECK_MS = 15_000;
/** Шаг ручной корректировки очков. */
const SCORE_STEP = 10;

/** Убранные ведущим участники (когда): 15 с таблица их не возвращает, пока не придёт удаление из списка. */
const removedRecently = new Map<string, number>();

export function HostConsole() {
  const { code = "" } = useParams();
  return (
    <HostGate skeleton={<ConsoleSkeleton />}>{(user) => <HostConsoleContent code={code} user={user} />}</HostGate>
  );
}

function HostConsoleContent({ code, user }: { code: string; user: AuthUser }) {
  const [state, retry] = useSessionByCode(code, { hostId: user.uid });

  if (state.status === "loading") return <Pending skeleton={<ConsoleSkeleton />} label="Открываем пульт" />;
  if (state.status === "notFound")
    return (
      <Message title="Сессия не найдена">
        <p>Проверьте код: {code}</p>
        <div className="actions">
          <Link className="btn btn--secondary btn--block" to="/studio">
            В студию
          </Link>
        </div>
      </Message>
    );
  if (state.status === "error") return <LoadFailed onRetry={retry}>{state.message}</LoadFailed>;
  if (!permissions.canControlSession(user.uid, state.session)) {
    return (
      <Message title="Чужая сессия">
        <p>Эту сессию запускал другой ведущий.</p>
        <div className="actions">
          <Link className="btn btn--secondary btn--block" to="/studio">
            В студию
          </Link>
        </div>
      </Message>
    );
  }
  return <Console session={state.session} />;
}

/** Пульт слушает участников и ответы на текущий шаг — гости и экран зала их не слушают. */
function useHostData(session: Session): { participants: Participant[]; answers: Answer[]; error: string | null; loaded: boolean } {
  const [participants, setParticipantsState] = useState<Participant[]>([]);
  // Пришёл первый список участников (до него пустой список — «ещё не знаем», а не «никого нет»).
  const [loaded, setLoaded] = useState(false);
  const setParticipants = useCallback((list: Participant[]) => {
    setParticipantsState(list);
    setLoaded(true);
  }, []);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [error, setError] = useState<string | null>(null);
  const playing = session.state.phase === "playing";

  useEffect(
    () => participantsRepo.watch(session.id, setParticipants, () => setError("Нет доступа к участникам сессии.")),
    [session.id, setParticipants],
  );

  useEffect(() => {
    setAnswers([]);
    if (!playing) return;
    return answersRepo.watch(session.id, session.state.step, setAnswers, () => setError("Нет доступа к ответам."));
  }, [session.id, session.state.step, playing]);

  return { participants, answers, error, loaded };
}

function Console({ session }: { session: Session }) {
  const { participants, answers, error: dataError, loaded: participantsLoaded } = useHostData(session);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  /** Подготовка комнаты после общего подтверждения, но до sessionsRepo.finish; у обычных игр отсутствует. */
  const finishPrepare = useRef<(() => Promise<void>) | undefined>(undefined);
  const [confirmAward, setConfirmAward] = useState(false);
  // Мероприятие из блоков: «Завершить игру» в блоке — конец блока (перерыв), а не конец вечера.
  const [confirmBlock, setConfirmBlock] = useState(false);
  // Управляемое командное лобби (свой сервер): настройки — из потока лобби (с исключёнными) или снимка сессии.
  const { formation } = useLobbyFormation(session);
  const managed = formation !== null;
  const managedRef = useRef(managed);
  managedRef.current = managed;
  useRemovedTeamsCleanup(session, participants, managed, participantsLoaded);
  // «Начать игру», а гости без команды: распределить, где есть места, или начать — подключатся позже (ТЗ 7.3).
  const [confirmStart, setConfirmStart] = useState(false);
  // Идёт действие формирования (разделить, перевести…) — «Начать игру» ждёт (ТЗ 7.3).
  const [formationBusy, setFormationBusy] = useState(false);
  const roster = useMemo(() => lobbyRoster(participants), [participants]);
  const waitingNow = roster.waiting.length;
  // Все ожидающие ушли в команды, пока открыт вопрос «N гостей без команды», — закрываем его, а не пишем «0 гостей».
  useEffect(() => {
    if (confirmStart && waitingNow === 0 && !busy) setConfirmStart(false);
  }, [confirmStart, waitingNow, busy]);
  const program = session.program ?? null;
  const inBlock = program?.at === "block" && session.state.phase === "playing";
  const [toast, showToast] = useToast();
  const [params, setParams] = useSearchParams();
  const [picking, setPickingState] = useState(params.get("pick") === "1");
  const [tab, setTab] = useState<PultTab>("game");
  const setPicking = (value: boolean) => {
    setPickingState(value);
    if (!value && params.has("pick")) setParams({}, { replace: true });
  };
  const link = playUrl(session.code);
  const phones = participants.filter((p) => p.kind === "player").length;
  const mechanic = getMechanic(session.mechanic);
  const content = useMemo(
    () => (mechanic ? mechanic.parse(snapshotContent(session.gameSnapshot)) : null),
    [mechanic, session.gameSnapshot],
  );
  const latest = useRef(session);
  latest.current = session;
  useTheme(session.themeId, session.branding);

  useEffect(() => {
    void clock.sync();
  }, []);

  // Экран зала и гости слушают только документ сессии, поэтому новые участники попадают туда
  // через таблицу лидеров (с номером при одинаковых именах и с капитаном команды).
  useEffect(() => {
    if (session.state.phase === "finished") return;
    // У «Матрёшки» таблицу ведёт пульт комнаты: опоздавшие болельщики не должны возвращаться сюда с нулём очков.
    if (session.mechanic === "matryoshka") return;
    const additions = leaderboardAdditions(session.leaderboard, participants, session.playMode);
    // Только что убранного ведущим не возвращаем: событие «участник удалён» может прийти позже таблицы.
    for (const pid of Object.keys(additions)) if (Date.now() - (removedRecently.get(pid) ?? 0) < 15_000) delete additions[pid];
    if (Object.keys(additions).length > 0) {
      sessionsRepo.upsertLeaderboard(session.id, additions).catch(() => setError("Не удалось обновить список игроков."));
    }
  }, [participants, session.id, session.mechanic, session.leaderboard, session.playMode, session.state.phase]);

  // Капитан команды вышел (телефон давно молчит) — капитаном становится следующий участник.
  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  useEffect(() => {
    if (session.playMode !== "teams" || session.state.phase === "finished") return;
    const check = () => {
      // Управляемое лобби: сначала согласные быть капитаном; сервер перепроверяет автосмену (ТЗ 6.5).
      const auto = managedRef.current;
      const changes = captainChanges(participantsRef.current, Date.now() + clock.offset(), { managed: auto });
      for (const [teamId, uid] of Object.entries(changes)) {
        void participantsRepo.setCaptain(session.id, teamId, uid, auto).catch(() => undefined);
      }
    };
    const timer = window.setInterval(check, CAPTAIN_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [session.id, session.playMode, session.state.phase]);

  // Идёт запись «Начать игру» — фоновые записи лобби (звёздочки команд) её не перебивают.
  const starting = useRef(false);
  // Названия команд скрыты: экран зала показывает «Команда 1 ★★★» — звёздочки по числу телефонов.
  const reveal = teamsReveal(session.state);
  const sizesKey = sizesString(
    Object.fromEntries(
      participants
        .filter((p) => p.kind === "team")
        .map((t) => [t.id, Math.min(100, participants.filter((p) => p.kind === "player" && p.teamId === t.id).length)]),
    ),
  );
  useEffect(() => {
    if (!reveal.hidden || session.state.phase !== "lobby") return;
    // Сравнение без учёта порядка ключей: база (jsonb) возвращает их в своём порядке.
    if (sizesString(reveal.sizes ?? {}) === sizesKey) return;
    const timer = window.setTimeout(() => {
      // Ведущий как раз жмёт «Начать игру» (или игра уже началась) — звёздочки больше не нужны, а запись
      // получила бы отказ сразу после касания.
      if (starting.current || latest.current.state.phase !== "lobby") return;
      const current = teamsReveal(latest.current.state);
      if (!current.hidden) return;
      void sessionsRepo
        .apply(session.id, { state: { teams: { ...current, sizes: JSON.parse(sizesKey) as Record<string, number> } }, expect: { phase: "lobby" } })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [sizesKey, reveal.hidden, reveal.sizes, session.id, session.state.phase]);

  // Счётчик «Ответили: N» для экрана зала — не чаще раза в 2 секунды. Механика со своим счётчиком
  // (`ownAnswered`: голоса, ставки, оценки) пишет его сама — не спорим с ней.
  // Ответ, оставшийся с прошлого показа вопроса, не считаем — как и механика при подсчёте очков (паспорт квиза, К-Н-6).
  const ownCount = answers.filter((a) => a.step === session.state.step && !olderThanShow(session.state, a.submittedAt)).length;
  const lastCountWrite = useRef(0);
  const countsItself = mechanic?.ownAnswered === true;
  useEffect(() => {
    if (countsItself || session.state.stage !== "question" || ownCount === session.state.answered) return;
    const wait = Math.max(0, lastCountWrite.current + ANSWERED_THROTTLE_MS - Date.now());
    const timer = window.setTimeout(() => {
      lastCountWrite.current = Date.now();
      if (latest.current.state.stage === "question") {
        const { step } = latest.current.state;
        void sessionsRepo.apply(session.id, { state: { answered: ownCount }, expect: { step, stage: "question" } }).catch(() => undefined);
      }
    }, wait);
    return () => window.clearTimeout(timer);
  }, [ownCount, countsItself, session.id, session.state.stage, session.state.answered]);

  const control: SessionControl = useMemo(
    () => ({
      apply: (change: SessionChange) => sessionsRepo.apply(session.id, change),
      clearAnswers: (step: number) => answersRepo.clearStep(session.id, step),
      freshAnswers: (step: number) => answersRepo.list(session.id, step),
      requestFinish: (prepare) => {
        const p = latest.current.program;
        if (p?.at === "block" && latest.current.state.phase === "playing") setConfirmBlock(true);
        else {
          finishPrepare.current = prepare;
          setConfirmFinish(true);
        }
      },
    }),
    [session.id],
  );

  /** «Начать игру»: в управляемом лобби — сначала проверки ТЗ 7.3 и вопрос о гостях без команды. */
  function requestStart() {
    if (formationBusy || busy) return;
    if (formation && session.playMode === "teams") {
      const blockers = startBlockers(formation, participants, session.leaderboard);
      if (blockers.length > 0) {
        setError(blockers.join(" "));
        return;
      }
      if (waitingNow > 0) {
        setError(null);
        setConfirmStart(true);
        return;
      }
    }
    void start();
  }

  const formationRef = useRef(formation);
  formationRef.current = formation;

  /** «Распределить, где есть места» и начать: гости не на связи остаются ждать (их подключит ведущий потом). */
  async function assignAndStart() {
    if (!formation || !teamLobbyRepo) return;
    setBusy(true);
    setError(null);
    try {
      // Сразу после действия в карточке поток мог ещё не принести новую revision: один повтор со свежей через секунду.
      const repo = teamLobbyRepo;
      const assign = () => repo.autoAssign(session.id, formationRef.current?.revision ?? formation.revision, []);
      const result = await assign().catch(async (e: unknown) => {
        if (errorCodeOf(e) !== "formation-changed") throw e;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return assign();
      });
      const placed = Object.keys(result.assigned ?? {}).length;
      const left = waitingNow - placed;
      showToast(left > 0 ? `Распределили: ${placed}. Ждут ведущего: ${left} (не на связи, исключены или нет мест).` : `Распределили: ${placed}.`);
    } catch (e) {
      setError(teamLobbyError(e));
      setBusy(false);
      return;
    }
    setBusy(false);
    setConfirmStart(false);
    await start();
  }

  async function start() {
    starting.current = true;
    setBusy(true);
    setError(null);
    try {
      // Только из лобби: отставший второй пульт не вернёт идущую игру к первому вопросу.
      // Начало игры открывает названия команд, даже если их не представили.
      const teams = session.state.teams ? { teams: null } : {};
      await sessionsRepo.apply(session.id, { state: { ...startState(), startedAt: null, ...teams }, expect: { phase: "lobby" } });
    } catch (e) {
      if (errorCodeOf(e) !== "failed-precondition") setError("Не удалось начать игру. Проверьте интернет.");
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      // Комнатная игра сначала подтверждает свой finish и записывает итоги; отмена окна не запускает prepare.
      if (finishPrepare.current) await finishPrepare.current();
      // Завершение сразу сохраняет компактные итоги для «Истории игр».
      await sessionsRepo.finish(latest.current, phones);
      finishPrepare.current = undefined;
      setConfirmFinish(false);
      // После награждения — «Спасибо»: чаевые ведущему, отзыв и канал (решение владельца 15 октября 2026).
      // Ведущий может убрать слайд — под ним итоги игры.
      // Закрыли в лобби без игроков — благодарить не за что, слайда нет. Экран игры без слайдов платформы («Олимп») его не
      // покажет — не ставим.
      if (Object.keys(latest.current.leaderboard).length > 0 && finaleSlides(latest.current.mechanic)) {
        void sessionsRepo.apply(session.id, { state: { slide: thanksSlide(slideId(), edition() === "lite") } }).catch(() => undefined);
      }
    } catch {
      setError("Не удалось завершить игру. Проверьте интернет.");
    } finally {
      setBusy(false);
    }
  }

  /** Конец блока вечера: итоги блока, общий счёт, перерыв (после последнего — итоги вечера). */
  async function endBlock() {
    const p = latest.current.program;
    if (!p || !sessionsRepo.program) return;
    setBusy(true);
    setError(null);
    try {
      await sessionsRepo.program(session.id, "break", p.index);
      setConfirmBlock(false);
    } catch (e) {
      if (errorCodeOf(e) === "failed-precondition") setConfirmBlock(false);
      else setError("Не удалось завершить блок. Проверьте интернет.");
    } finally {
      setBusy(false);
    }
  }

  /** Досрочное награждение: пьедестал по текущему счёту с любого этапа игры. */
  async function award() {
    setBusy(true);
    setError(null);
    try {
      const { step, stage } = latest.current.state;
      await sessionsRepo.apply(session.id, { ...awardNow(latest.current), expect: { phase: "playing", step, stage } });
      setConfirmAward(false);
    } catch (e) {
      if (errorCodeOf(e) !== "failed-precondition") setError("Не получилось. Проверьте интернет.");
      else setConfirmAward(false);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      showToast("Ссылка скопирована");
    } catch {
      showToast("Не удалось скопировать. Покажите гостям QR-код.");
    }
  }

  const { phase } = session.state;
  // Игра завершилась (с этого пульта или с другого) — показываем итоги и «В студию».
  useEffect(() => {
    if (phase === "finished") setTab("game");
  }, [phase]);
  const HostControls = mechanic?.HostControls;
  const withScreen = session.screenMode !== "none";
  const menu: MenuAction[] = [{ label: "В студию", to: "/studio" }];
  if (withScreen) menu.unshift({ label: "Открыть экран зала в новой вкладке", onClick: () => window.open(`/screen/${session.code}`, "_blank") });
  // Случайно выбрали «Пульт» не на том устройстве (например, на компьютере у проектора) — снова выбор «Пульт / Экран зала».
  if (withScreen && phase !== "finished")
    menu.unshift({
      label: "Пульт или экран зала?",
      onClick: () => {
        setPicking(true);
        window.scrollTo({ top: 0, behavior: "smooth" });
      },
    });
  // Самостоятельная игра («Олимп») ведётся своим пультом: общие звуки, музыка и слайды не нужны.
  const standalone = Boolean(mechanic?.standalone);
  const tools = withScreen && !standalone;
  const tabs = PULT_TABS.filter((t) => tools || !t.screenOnly);
  const apply = (change: SessionChange) => sessionsRepo.apply(session.id, change);

  /** Жеребьёвка: жребий среди участников таблицы, слайд с монеткой и (если игра умеет) право первого хода. */
  async function runDraw() {
    const s = latest.current;
    const pool: Array<[string, LeaderboardEntry]> = Object.entries(s.leaderboard);
    const won = drawWinner(pool);
    if (!won) return;
    const [pid, entry] = won;
    const slide = drawSlide(slideId(), pool.map(([, e]) => e.name), entry.name, Date.now() + clock.offset());
    const turn = mechanic?.firstTurn && content !== null ? mechanic.firstTurn(s, content, pid) : null;
    try {
      // Право первого хода — только там, где его видел ведущий: второй пульт успел открыть клетку — жеребьёвка не
      // перепишет выбирающего («Ставка на знания», паспорт, С-Н-12).
      const expect = turn ? { expect: { phase: s.state.phase, step: s.state.step, stage: s.state.stage } } : {};
      await apply({ ...(turn ?? {}), state: { ...(turn?.state ?? {}), slide }, ...expect });
    } catch (e) {
      setError(errorCodeOf(e) === "failed-precondition" ? "Игра изменилась — нажмите ещё раз." : "Не получилось провести жеребьёвку. Проверьте интернет.");
    }
  }
  const slide = session.state.slide ?? null;
  // Перерыв на время уходит сам, даже если пульт на вкладке «Музыка» или «Гости» (QA 22 октября 2026, M3).
  useTechBreakAutoEnd(slide, () => latest.current.state.slide ?? null, apply);
  // Опрос экрана идёт и без экрана зала: по нему сервер знает, что пульт открыт (Н-5 — «Пульт не открыт» в студии).
  const screen = useScreenStatus(session.id, phase !== "finished");
  // Телефон ведущего не гаснет, пока идёт вечер.
  useWakeLock(phase !== "finished");
  const screenLabel = screen === undefined || !withScreen ? null : screenStatusLabel(screen);
  // Сколько идёт вечер: с первого гостя (сервер), пока он не записан — по самому раннему входу.
  const firstJoin = participants.reduce<number | null>((min, p) => (typeof p.joinedAt === "number" && (min === null || p.joinedAt < min) ? p.joinedAt : min), null);
  const eventStart = session.eventStartedAt ?? firstJoin;
  const clockNow = useServerNow(20_000, phase !== "finished" && eventStart !== null);

  return (
    <main className="page page--pult">
      <TopBar title="Пульт" actions={menu} leaveWarning="Игра продолжится: гости играют дальше, пульт откроете снова из «Идёт игра» в студии." />
      <p className="pult-status" aria-live="polite">
        <span className="pult-status__code">{formatSessionCode(session.code)}</span>
        <span>{session.playMode === "teams" ? `телефонов: ${phones}` : `игроков: ${phones}`}</span>
        <span>{phase === "lobby" ? "ждём гостей" : phase === "playing" ? "идёт игра" : "завершена"}</span>
        {program && phase === "playing" && (
          <span>{program.at === "block" ? `блок ${program.index + 1} из ${program.blocks.length}` : program.at === "break" ? "перерыв" : "итоги вечера"}</span>
        )}
        {phase !== "finished" && eventStart !== null && <span title="Сколько идёт вечер (с первого гостя)">вечер {elapsedClock(clockNow - eventStart)}</span>}
        {screenLabel && <span className={screenLabel.ok ? "pult-status__screen is-ok" : "pult-status__screen"}>{screenLabel.text}</span>}
      </p>

      {picking && withScreen && phase !== "finished" && (
        <RolePicker code={session.code} onPult={() => setPicking(false)} />
      )}

      {session.state.peek && (
        <div className="pult-banner" role="status">
          <span className="line-clamp">На экране {session.state.peek === "round" ? "счёт раунда" : "таблица"}</span>
          <button type="button" className="btn btn--secondary" onClick={() => void apply({ state: { peek: null } }).catch(() => undefined)}>
            Убрать
          </button>
        </div>
      )}

      {slide && (
        <div className="pult-banner" role="status">
          <span className="line-clamp">На экране {slide.kind === "image" ? "показ" : "слайд"}{slide.title ? ` «${slide.title}»` : ""}</span>
          {slide.kind === "image" && <DeckStepper slide={slide} onApply={apply} />}
          <button type="button" className="btn btn--secondary" onClick={() => void apply({ state: { slide: null } }).catch(() => undefined)}>
            Убрать
          </button>
        </div>
      )}

      <div className="pult-panel" role="tabpanel" id={`pult-panel-${tab}`} aria-labelledby={`pult-tab-${tab}`}>
        {/* Пульт игры не размонтируется на других вкладках: начатый выбор (соперник батла, ставка) не теряется,
            фоновые записи (голоса, подарки, фишки на экран) идут дальше. */}
        {phase === "playing" && HostControls && content !== null && (
          <section className="card" hidden={tab !== "game"}>
            <Suspense fallback={null}>
              <HostControls
                key={program ? `${program.at}-${program.index}` : "game"}
                session={session}
                content={content}
                answers={answers}
                participants={participants}
                control={control}
                rehearsal={false}
              />
            </Suspense>
            <HostTeamSuggestions session={session} participants={participants} />
          </section>
        )}
        {tab === "game" && (
          <>
            {phase === "lobby" && (
              <>
                <JoinCard session={session} link={link} compact={false} onCopy={() => void copyLink()} />
                {formation && session.playMode === "teams" && (
                  <TeamFormationCard session={session} participants={participants} formation={formation} onToast={showToast} onBusy={setFormationBusy} />
                )}
                {session.playMode === "teams" && <TeamsCard session={session} onApply={apply} onStart={requestStart} starting={busy || formationBusy || !mechanic} />}
                {!managed && <LobbyNames session={session} onMore={() => setTab("people")} />}
                {program && (
                  <p className="muted small">
                    Вечер из {program.blocks.length} {program.blocks.length === 1 ? "блока" : "блоков"}: {program.blocks.map((b, i) => `${i + 1}. ${b.title}`).join(" · ")}
                  </p>
                )}
                <button className="btn btn--block" disabled={busy || formationBusy || !mechanic} onClick={requestStart}>
                  {program ? `Начать вечер: «${program.blocks[0]?.title ?? ""}»` : "Начать игру"}
                </button>
                {/* Передумали или сессия создана по ошибке — закрыть, не начиная игру. */}
                <button className="btn btn--quiet btn--block" disabled={busy} onClick={() => { finishPrepare.current = undefined; setConfirmFinish(true); }}>
                  Завершить сессию без игры
                </button>
              </>
            )}
            {phase === "playing" && !standalone && <AddTimeButton session={session} now={() => Date.now() + clock.offset()} onApply={apply} />}
            {phase === "playing" && withScreen && !mechanic?.ownPeek && !standalone && <PeekCard session={session} onApply={apply} />}
            {/* Перерыв и итоги вечера ведёт своя карточка («Награждение вечера»). */}
            {/* Механики со своим награждением на пульте (`ownAward`: партии, «Закончить и наградить») — без общей кнопки. */}
            {phase === "playing" && !standalone && !mechanic?.ownAward && session.mechanic !== EVENING_MECHANIC && session.state.stage !== "podium" && hasPodium(session.leaderboard) && (
              <>
                <button className="btn btn--secondary btn--block" disabled={busy || !canAwardNow(session.state)} onClick={() => setConfirmAward(true)}>
                  Наградить сейчас
                </button>
                {!canAwardNow(session.state) && <p className="muted small">Наградить можно после того, как покажете ответ.</p>}
              </>
            )}
            {/* Фотоотчёт: до 3 общих фото на игру — и во время игры, и после «Завершить игру». */}
            {phase !== "lobby" && <EventPhotosCard sessionId={session.id} />}
            {/* Неполадки (звук, экран, связь): заставка с музыкой одним касанием, «Убрать» — в плашке сверху. */}
            {/* Перерыв без времени или на 3–20 минут; та же кнопка заканчивает его — игра с того же места. */}
            {phase !== "finished" && tools && (
              <TechBreak slide={slide} busy={busy} newId={slideId} onApply={async (change) => void (await apply(change))} onError={setError} />
            )}
            {phase === "playing" && withScreen && session.state.stage === "question" && session.state.timeLimit !== null && slide?.kind === "tech" && (
              <p className="muted small">Таймер вопроса идёт и во время паузы — после неё нажмите «+10 секунд», если гости не успели.</p>
            )}
            {/* Жеребьёвка: монетка на экране выбирает среди подключившихся, кто ходит первым. */}
            {/* В лобби жребий потерялся бы при «Начать игру» (право первого хода ставится в идущей игре). */}
            {phase === "playing" && tools && Object.keys(session.leaderboard).length >= 2 && (
              <button
                type="button"
                className={slide?.kind === "draw" ? "btn btn--block" : "btn btn--secondary btn--block"}
                disabled={busy}
                aria-pressed={slide?.kind === "draw"}
                onClick={() =>
                  slide?.kind === "draw" ? void apply({ state: { slide: null } }).catch(() => setError("Не получилось убрать жеребьёвку. Проверьте интернет.")) : void runDraw()
                }
              >
                {slide?.kind === "draw" ? "▶ Убрать монетку — вернуться к игре" : "Жеребьёвка — кто ходит первым"}
              </button>
            )}
            {/* Опоздавшие: крупный QR входа поверх игры, пока ведущий не уберёт. */}
            {phase === "playing" && tools && (
              <button
                type="button"
                className={slide?.kind === "join" ? "btn btn--block" : "btn btn--secondary btn--block"}
                disabled={busy}
                aria-pressed={slide?.kind === "join"}
                onClick={() =>
                  void apply({ state: { slide: slide?.kind === "join" ? null : joinSlide(slideId()) } }).catch(() =>
                    setError(slide?.kind === "join" ? "Не получилось убрать QR. Проверьте интернет." : "Не получилось показать QR. Проверьте интернет."),
                  )
                }
              >
                {slide?.kind === "join" ? "▶ Убрать QR — вернуться к игре" : "QR для опоздавших на экран"}
              </button>
            )}
            {phase === "playing" && (
              <>
                <JoinCard session={session} link={link} compact onCopy={() => void copyLink()} />
                <button className="btn btn--quiet btn--block" disabled={busy} onClick={() => { finishPrepare.current = undefined; if (inBlock) setConfirmBlock(true); else setConfirmFinish(true); }}>
                  {inBlock ? "Завершить блок досрочно" : program ? "Завершить вечер досрочно" : "Завершить игру досрочно"}
                </button>
              </>
            )}
            {/* Ведущий ещё на площадке — сразу «Проведено» по мероприятию из календаря (клиенту — «Провели»). */}
            {phase === "finished" && Object.keys(session.leaderboard).length > 0 && (
              <HeldPrompt owner={false} hostId={session.hostId} onToast={showToast} />
            )}
            {phase === "finished" && (
              <section className="card">
                <h2>{Object.keys(session.leaderboard).length === 0 ? "Сессия закрыта" : "Игра завершена"}</h2>
                {/* Закрыли в лобби без игроков — итогов нет, ссылка вела бы на «Итоги не найдены». */}
                <p>{Object.keys(session.leaderboard).length === 0 ? "Игра не начиналась — в «Историю игр» она не попала." : "Итоги сохранены в «Истории игр»."}</p>
                <div className="actions">
                  {Object.keys(session.leaderboard).length > 0 && (
                    <Link className="btn btn--block" to={`/results/${session.id}`}>
                      Открыть итоги
                    </Link>
                  )}
                  <Link className="btn btn--secondary btn--block" to="/studio">
                    В студию
                  </Link>
                </div>
                {withScreen && Object.keys(session.leaderboard).length > 0 && finaleSlides(session.mechanic) && (
                  <button
                    type="button"
                    className="btn btn--quiet btn--block"
                    onClick={() => void apply({ state: { slide: slide?.kind === "thanks" ? null : thanksSlide(slideId(), edition() === "lite") } }).catch(() => undefined)}
                  >
                    {slide?.kind === "thanks" ? "Убрать «Спасибо» — показать итоги" : "«Спасибо» с QR чаевых, отзыва и канала — на экран"}
                  </button>
                )}
              </section>
            )}
          </>
        )}
        {tab === "sounds" && <SoundPad onCue={(cue) => apply({ state: { cue } })} />}
        {tab === "music" && <MusicPanel session={session} onApply={apply} />}
        {tab === "slides" && <SlidesPanel session={session} onApply={apply} />}
        {tab === "people" && formation && session.playMode === "teams" && session.state.phase === "playing" && (
          <TeamFormationCard session={session} participants={participants} formation={formation} onToast={showToast} onBusy={setFormationBusy} />
        )}
        {tab === "people" && <PeopleCard session={session} participants={participants} phones={phones} onToast={showToast} />}
        {tab === "hardware" && <HardwarePanel session={session} onToast={showToast} />}
        {(error ?? dataError) && (
          <p className="error" role="alert">
            {error ?? dataError}
          </p>
        )}
      </div>

      <nav className="pult-tabs" aria-label="Разделы пульта">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            id={`pult-tab-${t.id}`}
            className="pult-tabs__btn"
            aria-current={tab === t.id ? "page" : undefined}
            aria-controls={`pult-panel-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            <Icon name={t.icon} className="pult-tabs__icon" />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <ConfirmDialog
        open={confirmFinish}
        title={session.state.phase === "lobby" ? "Завершить сессию?" : "Завершить игру?"}
        confirmLabel={session.state.phase === "lobby" ? "Завершить сессию" : "Завершить игру"}
        busy={busy}
        error={error}
        onConfirm={() => void finish()}
        onCancel={() => { finishPrepare.current = undefined; setConfirmFinish(false); }}
      >
        <p>
          {session.state.phase === "lobby"
            ? "Игра так и не начнётся: гости увидят, что она закончена, код перестанет работать. Вернуть сессию нельзя — для новой игры создайте новую."
            : "Гости увидят финал и итоговую таблицу. Продолжить эту игру после завершения нельзя."}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmBlock}
        title={program ? `Завершить блок ${program.index + 1} «${program.blocks[program.index]?.title ?? ""}»?` : "Завершить блок?"}
        confirmLabel="Завершить блок"
        busy={busy}
        error={error}
        onConfirm={() => void endBlock()}
        onCancel={() => setConfirmBlock(false)}
      >
        <p>
          {program && program.index < program.blocks.length - 1
            ? `На экране — победители блока и общий счёт вечера. Дальше — «${program.blocks[program.index + 1]?.title ?? ""}»: начнёте кнопкой, когда гости будут готовы.`
            : "Это последний блок: дальше итоги вечера и награждение по сумме всех блоков."}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmStart}
        title={`${waitingNow} ${plural(waitingNow, "гость", "гостя", "гостей")} пока без команды`}
        confirmLabel={roster.teams.length > 0 ? "Распределить, где есть места" : "Начать — подключатся позже"}
        busy={busy}
        error={confirmStart ? error : null}
        onConfirm={() => {
          if (roster.teams.length > 0) void assignAndStart();
          else {
            setConfirmStart(false);
            void start();
          }
        }}
        onCancel={() => setConfirmStart(false)}
      >
        <p>
          Ждать их не обязательно: кто придёт позже, попадёт в команду со свободным местом.
          {roster.teams.length > 0 ? " Распределим тех, кто на связи; остальные подождут ведущего." : ""}
        </p>
        {roster.teams.length > 0 && (
          <button
            type="button"
            className="btn btn--secondary btn--block"
            disabled={busy}
            onClick={() => {
              setConfirmStart(false);
              void start();
            }}
          >
            Начать — подключатся позже
          </button>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmAward}
        title="Наградить сейчас?"
        confirmLabel="Перейти к награждению"
        busy={busy}
        error={error}
        onConfirm={() => void award()}
        onCancel={() => setConfirmAward(false)}
      >
        <p>
          Оставшиеся вопросы пропускаются, экран перейдёт к пьедесталу по текущему счёту.
          {session.state.stage === "question" ? " Ответы на открытый сейчас вопрос не засчитаются." : ""} «Назад» на пульте вернёт к таблице.
        </p>
      </ConfirmDialog>
      <Toast text={toast} />
    </main>
  );
}

/**
 * Команды в лобби: «Скрыть названия команд» (экран показывает «Команда 1 ★★★») и «Представить
 * команды» — по одной, крупно, в порядке подключения; в конце — все вместе.
 */
function TeamsCard({ session, onApply, onStart, starting }: { session: Session; onApply: (change: SessionChange) => Promise<unknown>; onStart: () => void; starting: boolean }) {
  const [busy, setBusy] = useState(false);
  const reveal = teamsReveal(session.state);
  const ordered = teamOrder(session.leaderboard);
  const presenting = reveal.shown !== null;
  const done = presentationDone(session.state, ordered.length);

  async function set(teams: TeamsReveal | null) {
    setBusy(true);
    try {
      await onApply({ state: { teams }, expect: { phase: "lobby" } });
    } catch {
      // Связь вернётся — ведущий нажмёт ещё раз.
    } finally {
      setBusy(false);
    }
  }

  if (presenting) {
    const shown = reveal.shown ?? 0;
    const current = ordered[shown];
    return (
      <section className="card teams-card" aria-live="polite">
        <p className="eyebrow">Представление команд</p>
        <p className="teams-card__now">
          {current ? (
            <>
              На экране: команда {current.number} из {ordered.length} — <NameText name={current.entry.name} />
            </>
          ) : (
            "На экране все команды"
          )}
        </p>
        <div className="actions">
          {/* Все команды представлены — дальше сразу игра (кнопка не прячется внизу страницы). */}
          {done && (
            <button type="button" className="btn btn--block" disabled={busy || starting} onClick={onStart}>
              Начать игру
            </button>
          )}
          {!done && (
            <button type="button" className="btn btn--block" disabled={busy} onClick={() => void set({ ...reveal, shown: shown + 1 })}>
              {shown + 1 >= ordered.length ? "Показать все команды" : "Следующая команда"}
            </button>
          )}
          <button type="button" className="btn btn--secondary btn--block" disabled={busy || shown === 0} onClick={() => void set({ ...reveal, shown: Math.max(0, shown - 1) })}>
            Назад
          </button>
          <button type="button" className="btn btn--quiet btn--block" disabled={busy} onClick={() => void set({ hidden: false, shown: null })}>
            Закончить представление
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="card teams-card">
      <label className="choice teams-card__hide">
        <input type="checkbox" checked={reveal.hidden} disabled={busy} onChange={(e) => void set({ hidden: e.target.checked, shown: null })} />
        <span className="choice__text">
          <span className="choice__title">Скрыть названия команд</span>
          <span className="choice__hint">Включено сразу: пока все подключаются, экран показывает «Команда 1 ✱✱✱✱ · ★★» (звёздочки — телефоны). Названия откроются на «Представить команды» или с началом игры.</span>
        </span>
      </label>
      <button type="button" className="btn btn--secondary btn--block" disabled={busy || ordered.length === 0} onClick={() => void set({ ...reveal, shown: 0 })}>
        Представить команды
      </button>
    </section>
  );
}

const LOBBY_NAMES = 12;

/** Кто уже подключился — коротко, на главной вкладке пульта; все и правки — во вкладке «Гости». */
function LobbyNames({ session, onMore }: { session: Session; onMore: () => void }) {
  const board = rankedLeaderboard(session.leaderboard);
  if (board.length === 0) return <p className="muted small">Гости появятся здесь, как только отсканируют код.</p>;
  const rest = board.length - LOBBY_NAMES;
  return (
    <ul className="chips" aria-label={session.playMode === "teams" ? "Команды" : "Игроки"}>
      {board.slice(0, LOBBY_NAMES).map((entry) => (
        <li key={entry.id} className={entry.kind === "team" ? "chip chip--team" : "chip"} style={entry.colorIndex !== undefined ? ({ "--team-color": teamColorVar(entry.colorIndex) } as CSSProperties) : undefined}>
          {entry.name}
        </li>
      ))}
      {rest > 0 && (
        <li>
          <button type="button" className="chip chip--more" onClick={onMore}>
            и ещё {rest}
          </button>
        </li>
      )}
    </ul>
  );
}

type PultTab = "game" | "sounds" | "music" | "slides" | "people" | "hardware";

const PULT_TABS: Array<{ id: PultTab; label: string; icon: IconName; screenOnly?: boolean }> = [
  { id: "game", label: "Игра", icon: "game" },
  { id: "sounds", label: "Звуки", icon: "sound", screenOnly: true },
  { id: "music", label: "Музыка", icon: "music", screenOnly: true },
  { id: "slides", label: "Слайды", icon: "slides", screenOnly: true },
  { id: "people", label: "Гости", icon: "people" },
  { id: "hardware", label: "Кнопки", icon: "game" },
];

/**
 * Что это устройство: пульт или экран зала (после «Создать сессию»). Второе устройство — вход в
 * студию → «Идёт игра» → нужная роль, или games.joy-rest.ru/s и код.
 */
function RolePicker({ code, onPult }: { code: string; onPult: () => void }) {
  const navigate = useNavigate();
  return (
    <section className="card role-picker" aria-labelledby="role-title">
      <h2 id="role-title">Это устройство —</h2>
      <div className="tiles tiles--two">
        <button type="button" className="tile tile--big" onClick={onPult}>
          <Icon name="remote" className="tile__icon" />
          <span className="tile__label">Пульт</span>
        </button>
        <button type="button" className="tile tile--big" onClick={() => navigate(`/screen/${code}`)}>
          <Icon name="screen" className="tile__icon" />
          <span className="tile__label">Экран зала</span>
        </button>
      </div>
      <p className="muted small">
        Второе устройство: войдите в студию — сверху будет «Идёт игра» с кнопками «Пульт» и «Экран зала». Без входа —
        откройте {joinHost()}/s и введите код {formatSessionCode(code)}.
      </p>
    </section>
  );
}

function JoinCard({ session, link, compact, onCopy }: { session: Session; link: string; compact: boolean; onCopy: () => void }) {
  const [qrOpen, setQrOpen] = useState(!compact);
  useEffect(() => setQrOpen(!compact), [compact]);
  return (
    <section className="card card--center" aria-label="Вход для гостей">
      <p className="eyebrow">{compact ? "Код для опоздавших" : "Код игры"}</p>
      <div className={compact ? "big-code big-code--small" : "big-code"}>{formatSessionCode(session.code)}</div>
      {qrOpen && <QrCode value={link} label={`QR-код для входа в игру ${formatSessionCode(session.code)}`} />}
      {qrOpen && <p className="link-hint muted">{playUrlHint(session.code)}</p>}
      {qrOpen && <p className="muted small">{VPN_HINT}</p>}
      <div className="actions">
        {!compact && session.screenMode !== "none" && (
          <Link className="btn btn--block" to={`/screen/${session.code}`} target="_blank">
            Открыть экран зала
          </Link>
        )}
        {compact && (
          <button type="button" className="btn btn--quiet btn--block" aria-expanded={qrOpen} onClick={() => setQrOpen((v) => !v)}>
            {qrOpen ? "Скрыть QR-код" : "Показать QR-код"}
          </button>
        )}
        <button
          type="button"
          className={session.screenMode === "none" && !compact ? "btn btn--block" : "btn btn--secondary btn--block"}
          onClick={onCopy}
        >
          Скопировать ссылку
        </button>
      </div>
      {session.screenMode === "none" && !compact && (
        <p className="muted">Режим без экрана: покажите гостям этот QR-код со своего телефона.</p>
      )}
    </section>
  );
}

function PresenceDot({ state }: { state: "on" | "off" | "manual" }) {
  if (state === "manual") return <span className="presence presence--manual" title="Без телефона" aria-label="без телефона" />;
  return <span className={`presence presence--${state}`} title={state === "on" ? "На связи" : "Не на связи"} aria-label={state === "on" ? "на связи" : "не на связи"} />;
}

type Edit =
  | { kind: "rename"; pid: string; name: string }
  | { kind: "remove"; pid: string; name: string; team: boolean }
  | { kind: "points"; pid: string; name: string }
  | { kind: "add" };

/** id участника, которого ведущий добавил вручную (гость без телефона). */
function manualId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return "m" + Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

/** Игроки или команды: очки ±, переименовать, убрать, назначить капитана. */
function PeopleCard({
  session,
  participants,
  phones,
  onToast,
}: {
  session: Session;
  participants: Participant[];
  phones: number;
  onToast: (text: string) => void;
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [pointsInput, setPointsInput] = useState("");
  const now = Date.now() + clock.offset();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ranked = rankedLeaderboard(session.leaderboard);
  // Порядок строк не меняется от очков: иначе после «+10» список пересортировывается и следующее касание
  // попадает в другого игрока (решение владельца 17 октября 2026). Место — числом, новые — в конец.
  const order = useRef<string[]>([]);
  order.current = stableOrder(order.current, ranked.map((e) => e.id));
  const byId = new Map(ranked.map((e) => [e.id, e]));
  const board = order.current.map((id) => byId.get(id)).filter((e): e is (typeof ranked)[number] => e !== undefined);
  // Очки — только выбранному: ведущий касается игрока, строка подсвечивается, кнопки очков — у неё.
  const [selected, setSelected] = useState<string | null>(null);
  const teams = session.playMode === "teams";
  const finished = session.state.phase === "finished";
  const selectedId = selected !== null && byId.has(selected) ? selected : null;

  const adjust = useCallback(
    (pid: string, entry: LeaderboardEntry, delta: number) => {
      // Прибавка на сервере: три быстрых «+10» — это +30, а не +10.
      void sessionsRepo
        .apply(session.id, { addScore: { [pid]: delta } })
        .then(() => onToast(`${delta > 0 ? "+" : "−"}${Math.abs(delta)} — ${entry.name}`))
        .catch(() => onToast("Не удалось изменить очки. Проверьте интернет."));
    },
    [session.id, onToast],
  );

  async function makeCaptain(teamId: string, phone: Participant) {
    try {
      await participantsRepo.setCaptain(session.id, teamId, phone.id);
      onToast(`Капитан — ${phone.name}`);
    } catch {
      onToast("Не удалось назначить капитана.");
    }
  }

  async function confirmEdit(sign: 1 | -1 = 1) {
    if (!edit) return;
    setBusy(true);
    setError(null);
    try {
      if (edit.kind === "rename" || edit.kind === "add") {
        const name = cleanName(nameInput);
        if (!isValidName(name)) {
          setError("Введите имя.");
          setBusy(false);
          return;
        }
        if (edit.kind === "add") {
          // Гость без телефона: только в таблице, очки ставит ведущий.
          const used = Object.values(session.leaderboard).map((e) => e.colorIndex ?? -1);
          const entry: LeaderboardEntry = teams
            ? { name, kind: "team", score: 0, colorIndex: Math.max(-1, ...used) + 1 }
            : { name, kind: "player", score: 0 };
          await sessionsRepo.apply(session.id, { leaderboard: { [manualId()]: entry } });
          onToast(teams ? "Команда добавлена" : "Игрок добавлен");
        } else {
          const entry = session.leaderboard[edit.pid];
          // Участник, добавленный вручную, есть только в таблице.
          if (participants.some((p) => p.id === edit.pid)) await participantsRepo.rename(session.id, edit.pid, name);
          if (entry) await sessionsRepo.apply(session.id, { rename: { [edit.pid]: name } });
          onToast("Имя изменено");
        }
      } else if (edit.kind === "points") {
        const amount = Number.parseInt(pointsInput.replace(/\s/g, ""), 10);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000) {
          setError("Введите число от 1 до 100 000.");
          setBusy(false);
          return;
        }
        await sessionsRepo.apply(session.id, { addScore: { [edit.pid]: sign * amount } });
        onToast(`${sign > 0 ? "+" : "−"}${amount} — ${edit.name}`);
      } else {
        removedRecently.set(edit.pid, Date.now());
        if (participants.some((p) => p.id === edit.pid)) await participantsRepo.remove(session.id, edit.pid);
        if (session.leaderboard[edit.pid]) await sessionsRepo.apply(session.id, { leaderboard: { [edit.pid]: null } });
        onToast(edit.team ? "Команда убрана" : "Игрок убран");
      }
      setEdit(null);
    } catch {
      setError("Не получилось. Проверьте интернет и попробуйте снова.");
    } finally {
      setBusy(false);
    }
  }

  /** На связи ли телефон игрока или хотя бы один телефон команды. */
  function presence(pid: string): "on" | "off" | "manual" {
    if (teams) {
      const phones = participants.filter((p) => p.kind === "player" && p.teamId === pid);
      if (!participants.some((p) => p.id === pid)) return "manual";
      return phones.some((p) => isOnline(p, now)) ? "on" : "off";
    }
    const phone = participants.find((p) => p.id === pid);
    if (!phone) return "manual";
    return isOnline(phone, now) ? "on" : "off";
  }

  return (
    <section className="card">
      <h2>
        {teams ? "Команды" : "Игроки"}: {board.length}
      </h2>
      {teams && <p className="muted">Подключено телефонов: {phones}</p>}
      {!finished && (
        <button
          type="button"
          className="btn btn--secondary btn--block"
          onClick={() => {
            setNameInput("");
            setError(null);
            setEdit({ kind: "add" });
          }}
        >
          {teams ? "+ Добавить команду" : "+ Добавить игрока"}
        </button>
      )}
      {board.length === 0 ? (
        <p className="muted">Пока никого. Попросите гостей отсканировать QR-код.</p>
      ) : (
        <>
        {!finished && (
          <p className="muted small">
            {selectedId === null
              ? `Коснитесь ${teams ? "команды" : "игрока"} — появятся кнопки очков только для ${teams ? "неё" : "него"}.`
              : `Очки получает только выбранн${teams ? "ая команда" : "ый игрок"}. Другого — коснитесь его строки.`}
          </p>
        )}
        <ul className="people-list">
          {board.map((entry) => {
            const members = participants.filter((p) => p.kind === "player" && p.teamId === entry.id);
            const actions: MenuAction[] = [
              {
                label: "Очки: добавить или снять",
                onClick: () => {
                  setPointsInput("");
                  setError(null);
                  setEdit({ kind: "points", pid: entry.id, name: entry.name });
                },
              },
              {
                label: "Переименовать",
                onClick: () => {
                  setNameInput(entry.name);
                  setError(null);
                  setEdit({ kind: "rename", pid: entry.id, name: entry.name });
                },
              },
              {
                label: teams ? "Убрать команду" : "Убрать из игры",
                onClick: () => {
                  setError(null);
                  setEdit({ kind: "remove", pid: entry.id, name: entry.name, team: teams });
                },
              },
            ];
            return (
              <li key={entry.id} className={entry.id === selectedId ? "people-list__item is-selected" : "people-list__item"}>
                <button
                  type="button"
                  className="people-list__head people-list__pick"
                  aria-pressed={entry.id === selectedId}
                  disabled={finished}
                  onClick={() => setSelected((cur) => (cur === entry.id ? null : entry.id))}
                >
                  <span className="people-list__place" title="Место">{entry.place}</span>
                  <span className="people-list__name">
                    <PresenceDot state={presence(entry.id)} />
                    {entry.kind === "team" && (
                      <span className="team-dot" style={{ "--team-color": teamColorVar(entry.colorIndex) } as CSSProperties} aria-hidden />
                    )}
                    <NameText name={entry.name} />
                  </span>
                  <strong className="people-list__score">{entry.score}</strong>
                </button>
                {!finished && entry.id === selectedId && (
                  <div className="people-list__tools">
                    <button
                      type="button"
                      className="btn btn--secondary people-list__btn"
                      aria-label={`Минус ${SCORE_STEP} очков: ${entry.name}`}
                      onClick={() => adjust(entry.id, entry, -SCORE_STEP)}
                    >
                      −{SCORE_STEP}
                    </button>
                    <button
                      type="button"
                      className="btn btn--secondary people-list__btn"
                      aria-label={`Плюс ${SCORE_STEP} очков: ${entry.name}`}
                      onClick={() => adjust(entry.id, entry, SCORE_STEP)}
                    >
                      +{SCORE_STEP}
                    </button>
                    <ActionMenu icon="dots" label={`Действия: ${entry.name}`} actions={actions} />
                  </div>
                )}
                {teams && members.length > 0 && (
                  <ul className="people-list__members">
                    {members.map((m) => {
                      const captain = m.id === (entry.captainUid ?? "");
                      return (
                        <li key={m.id}>
                          <span>
                            <PresenceDot state={isOnline(m, now) ? "on" : "off"} />
                            {m.name}
                            {captain && <span className="muted"> · капитан</span>}
                          </span>
                          {!captain && !finished && (
                            <button type="button" className="btn btn--quiet" onClick={() => void makeCaptain(entry.id, m)}>
                              Сделать капитаном
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        </>
      )}

      <ConfirmDialog
        open={edit !== null}
        title={
          edit?.kind === "rename"
            ? "Новое имя"
            : edit?.kind === "add"
              ? teams
                ? "Новая команда"
                : "Новый игрок"
              : edit?.kind === "points"
                ? `Очки: ${edit.name}`
                : edit?.kind === "remove" && edit.team
                  ? "Убрать команду?"
                  : "Убрать игрока?"
        }
        confirmLabel={edit?.kind === "rename" ? "Сохранить имя" : edit?.kind === "add" ? "Добавить" : edit?.kind === "points" ? "Добавить очки" : "Убрать"}
        cancelLabel={edit?.kind === "points" ? "Закрыть" : "Отмена"}
        busy={busy}
        error={error}
        onConfirm={() => void confirmEdit(1)}
        onCancel={() => setEdit(null)}
      >
        {edit?.kind === "rename" || edit?.kind === "add" ? (
          <>
            <label className="field">
              {teams && edit.kind === "add" ? "Название команды" : "Имя"}
              <input maxLength={NAME_MAX_LENGTH} value={nameInput} autoComplete="off" onChange={(e) => setNameInput(e.target.value)} />
            </label>
            {edit.kind === "add" && <p className="muted small">Без телефона: участник есть в таблице, очки ставите вы.</p>}
          </>
        ) : edit?.kind === "points" ? (
          <>
            <label className="field">
              Сколько очков
              <input inputMode="numeric" pattern="[0-9]*" value={pointsInput} autoComplete="off" onChange={(e) => setPointsInput(e.target.value.replace(/\D/g, ""))} />
            </label>
            <button type="button" className="btn btn--secondary btn--block" disabled={busy} onClick={() => void confirmEdit(-1)}>
              Снять очки
            </button>
          </>
        ) : (
          <p>
            «{edit?.name}» пропадёт из таблицы вместе с очками.{" "}
            {edit?.kind === "remove" && edit.team ? "Телефоны команды смогут войти заново в другую команду." : "Гость сможет войти заново."}
          </p>
        )}
      </ConfirmDialog>
    </section>
  );
}

/** Прежний порядок строк без ушедших, новые — в конец (в порядке мест). */
function stableOrder(prev: readonly string[], ids: readonly string[]): string[] {
  const now = new Set(ids);
  const kept = prev.filter((id) => now.has(id));
  const seen = new Set(kept);
  return [...kept, ...ids.filter((id) => !seen.has(id))];
}

/** Число телефонов по командам — строкой с ключами по порядку (jsonb меняет порядок ключей). */
function sizesString(sizes: Record<string, number>): string {
  return JSON.stringify(Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
}
