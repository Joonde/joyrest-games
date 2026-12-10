import type { SuggestionValue, TeamSuggestions } from "../core/teamSuggestions";
/**
 * Интерфейсы слоя данных. Экраны, компоненты и механики работают только с ними
 * (экземпляры — в src/data/index.ts). Сейчас их реализует Firebase; при переезде
 * на свой сервер (Node.js + WebSocket) пишется новая реализация тех же интерфейсов,
 * а остальной код не меняется. Firebase-типы сюда не попадают.
 */
import type { ActivityPage } from "../core/activity";
import type { AgencyStaffProfile, StaffDirectory, StaffStyle } from "../core/agencyStaff";
import type { TeamStatusRow } from "../core/agencyAvailability";
import type { FinanceCatalog, FinanceDraft, FinanceDraftSummary, FinanceEventSeed, FinanceEventSummary, FinanceInput, FinanceStaff, FinanceStatus, PriceQuote, PriceSelection } from "../core/finance";
import type { ProgramAction } from "../core/program";
import type { HardwareBinding } from "../core/hardware";
import type {
  Deck,
  DeckPage,
  PollForm,
  PollSummary,
  SavedBranding,
  AvailabilityEntry,
  CalendarMember,
  AgencyEvent,
  EventLogLine,
  OrdersBoard,
  ClientDetails,
  OutreachMark,
  ClientResponse,
  ClientRecord,
  ContactMatches,
  Notice,
  NoticesState,
  EraseReport,
  TelegramStatus,
  TelegramHealth,
  SessionSummary,
  OfflinePlayer,
  OfferSummary,
  PublicOffer,
  RequestData,
  RequestStatus,
  VenueData,
  VenueRecord,
  VenueRequestRecord,
  VenueStatus,
  VenueUpload,
  Answer,
  CleanupReport,
  CreatedHost,
  Game,
  GamePatch,
  GameResult,
  HostAccount,
  HostLevel,
  LeaderboardEntry,
  LibraryProposal,
  LibraryVideo,
  EventPhoto,
  Finale,
  GuestReview,
  ReviewStatus,
  MediaUpload,
  MediaVariant,
  NewGame,
  NewSessionOptions,
  Participant,
  PointsEntry,
  ScreenReport,
  ScreenStatus,
  Session,
  SessionChange,
  SessionPhase,
  TeamFormationMode,
  TeamLobbyPublic,
  TeamLobbySnapshot,
  TeamMember,
  Track,
  TrackCategory,
  TrackInput,
  Unsubscribe,
  UserProfile,
  TrackClip,
  RoomInputEvent,
  RoomInputReply,
  RoomStreamEvent,
  RoomStreamKind,
} from "./types";

export interface AuthUser {
  uid: string;
  anonymous: boolean;
  email: string | null;
}

export interface AuthService {
  /** Колбэк вызывается сразу после восстановления входа и при каждом изменении. */
  watch(callback: (user: AuthUser | null) => void, onError: (error: Error) => void): Unsubscribe;
  signInHost(email: string, password: string): Promise<void>;
  /** Анонимный вход гостя или экрана зала; существующий вход сохраняется. */
  ensureSignedIn(): Promise<AuthUser>;
  signOut(): Promise<void>;
  /** Смена пароля вошедшего ведущего: нужен текущий пароль. */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /** Понятный текст ошибки входа или смены пароля. */
  describeError(error: unknown): string;
}

export interface UsersRepository {
  /** Профиль ведущего; для гостя и неизвестного аккаунта — null. */
  loadProfile(user: AuthUser): Promise<UserProfile | null>;
  /** Только admin: все ведущие. */
  listHosts(): Promise<HostAccount[]>;
  /**
   * Только admin: создаёт аккаунт ведущего с временным паролем. Вход администратора
   * при этом не меняется.
   */
  createHost(email: string, name: string, profession?: string): Promise<CreatedHost>;
  /** Только admin: отключение (active = false) блокирует вход и создание сессий. */
  setHostActive(uid: string, active: boolean): Promise<void>;
  /**
   * Только admin, только свой сервер: новый временный пароль ведущему (показывается один раз,
   * при входе ведущий задаёт свой). У Firebase без Cloud Functions этого нет — метода нет.
   */
  resetHostPassword?(uid: string): Promise<CreatedHost>;
  /** Только admin, только свой сервер: профессия в команде (`src/core/professions.ts`). */
  setProfession?(uid: string, profession: string): Promise<void>;
  /** Только admin, только свой сервер: роль доступа помощника (`src/core/accessRoles.ts`) или null. */
  setAccessRole?(uid: string, role: string | null): Promise<void>;
}

export interface GamesRepository {
  /** Общая библиотека агентства. */
  listAgency(): Promise<Game[]>;
  /** Личные игры ведущего. */
  listPersonal(ownerId: string): Promise<Game[]>;
  get(gameId: string): Promise<Game | null>;
  create(game: NewGame): Promise<string>;
  /**
   * Копия или дубль игры вместе с картинками: `mediaIds` — картинки, на которые ссылается
   * содержимое (их знает механика). В копии у картинок те же id.
   */
  copy(sourceGameId: string, mediaIds: string[], draft: NewGame): Promise<string>;
  /**
   * Свой сервер: сохранение сверяет версию игры, с которой правит этот человек. Игру за это время изменил другой —
   * ошибка `failed-precondition` (`conflictBy` в ней — его имя), ничего не записано. Свой сервер возвращает новую версию
   * игры (`updatedAt` после записи) — её запоминает черновик автосохранения; Firebase — ничего (версия неизвестна).
   */
  update(gameId: string, patch: GamePatch): Promise<number | null | void>;
  /** Свой сервер: «Сохранить мою версию поверх» — следующее сохранение без сверки версии. */
  overwriteNext?(gameId: string): void;
  /** Удаляет игру вместе со всеми её картинками. */
  remove(gameId: string): Promise<void>;
}

/**
 * Картинки игр. Хранятся отдельными документами, а не в документе игры и не в снимке
 * сессии: экран зала загружает их сам и заранее, телефоны гостей — только уменьшенную
 * версию и только в режиме «без экрана».
 */
export interface MediaRepository {
  /**
   * Сохраняет картинку и сразу возвращает её id: запись ставится в очередь и уходит на
   * сервер, когда есть связь (`saved` завершится после подтверждения сервера).
   */
  upload(gameId: string, image: MediaUpload): { mediaId: string; saved: Promise<void> };
  /** Картинка по id (с кэшем в памяти); null — картинки нет. */
  load(gameId: string, mediaId: string, variant: MediaVariant): Promise<Blob | null>;
  /** Удаляет оба варианта картинки. */
  remove(gameId: string, mediaId: string): Promise<void>;
  /** Чёткая версия для большого экрана; null — её нет (тогда экран берёт полную). Только свой сервер. */
  loadHd?(gameId: string, mediaId: string): Promise<Blob | null>;
}

export interface SessionsRepository {
  create(hostId: string, options: NewSessionOptions): Promise<{ id: string; code: string }>;
  /** Поиск по коду находит только незавершённые сессии (лобби и идущая игра). */
  findByCode(code: string): Promise<Session | null>;
  /** Для пульта: своя сессия по коду, в том числе завершённая. */
  findHostSessionByCode(code: string, hostId: string): Promise<Session | null>;
  /** По id: так гость, который уже в игре, видит сессию и после завершения. */
  get(sessionId: string): Promise<Session | null>;
  /** Подписка на документ сессии — единственное, что слушают гости и экран зала. */
  watch(sessionId: string, onChange: (session: Session | null) => void, onError: (error: Error) => void): Unsubscribe;
  /** Сессии ведущего, новые сверху. */
  listByHost(hostId: string): Promise<Session[]>;
  /**
   * «Игры сейчас»: идущие и ждущие гостей плюс две последние завершённые у каждого ведущего,
   * без снимка игры. Ведущему — свои, владельцу — все. Только свой сервер.
   */
  overview?(): Promise<SessionSummary[]>;
  /** Завершить игру из «Игр сейчас» (ведущий — свою, владелец — любую). Только свой сервер. */
  close?(sessionId: string, participantsCount: number): Promise<void>;
  /** «Убрать из списка» завершённую или брошенную игру (итоги остаются). Только свой сервер. */
  hide?(sessionId: string): Promise<void>;
  setPhase(sessionId: string, phase: SessionPhase): Promise<void>;
  upsertLeaderboard(sessionId: string, entries: Record<string, LeaderboardEntry>): Promise<void>;
  /** Только пульт: шаг игры и правки таблицы лидеров одной записью. */
  apply(sessionId: string, change: SessionChange): Promise<void>;
  /** Завершает игру и одной записью сохраняет компактные итоги для истории. */
  finish(session: Session, participantsCount: number): Promise<void>;
  /**
   * Мероприятие из блоков: «Завершить блок» (`break`), «Начать следующий блок» (`next`), «Итоги вечера»
   * (`final`); `from` — номер блока, который видит пульт (повтор и второй пульт не сдвинут вечер дважды).
   * Только свой сервер.
   */
  program?(sessionId: string, action: ProgramAction, from: number): Promise<void>;
  /**
   * Только admin: удаляет сессии старше `cutoff` вместе с участниками и ответами.
   * Итоги, которых ещё нет в истории, сохраняются перед удалением.
   */
  removeExpired(cutoff: number): Promise<CleanupReport>;
}

export interface ParticipantsRepository {
  getMine(sessionId: string, uid: string): Promise<Participant | null>;
  joinAsPlayer(sessionId: string, uid: string, name: string, teamId: string | null): Promise<void>;
  /** Создаёт команду; создатель становится капитаном. Возвращает id команды. */
  createTeam(sessionId: string, captainUid: string, name: string): Promise<string>;
  listTeams(sessionId: string): Promise<Participant[]>;
  /** Только пульт: переименовать игрока или команду. */
  rename(sessionId: string, pid: string, name: string): Promise<void>;
  /** Только пульт: убрать игрока или команду из игры. */
  remove(sessionId: string, pid: string): Promise<void>;
  /**
   * Только пульт: новый капитан команды. `auto` — автосмена ушедшего капитана (свой сервер, управляемое лобби): сервер
   * перепроверяет её и может отказать (`formation-changed`).
   */
  setCaptain(sessionId: string, teamId: string, uid: string, auto?: boolean): Promise<void>;
  /** Телефон капитана: «я на связи» (раз в 30 секунд). */
  touch(sessionId: string, uid: string): Promise<void>;
  /** Только свой сервер: игроки не на связи — новый телефон может войти за себя прежнего. */
  listOffline?(sessionId: string): Promise<OfflinePlayer[]>;
  /** Только свой сервер: войти за отключившегося игрока (этот телефон станет им). */
  claim?(sessionId: string, pid: string): Promise<void>;
  /** Только для пульта ведущего. */
  watch(sessionId: string, onChange: (participants: Participant[]) => void, onError: (error: Error) => void): Unsubscribe;
}

export type SubmitResult = "sent" | "rejected";

export interface AnswersRepository {
  submit(sessionId: string, step: number, pid: string, uid: string, value: unknown): Promise<SubmitResult>;
  /** Только для пульта ведущего: ответы на текущий шаг. */
  watch(sessionId: string, step: number, onChange: (answers: Answer[]) => void, onError: (error: Error) => void): Unsubscribe;
  /** Свой ответ (или ответ своей команды) — телефон после перезагрузки или для участника команды. */
  getOwn(sessionId: string, step: number, pid: string): Promise<Answer | null>;
  /** Только пульт: убрать ответы шага («Назад» с открытого вопроса). */
  clearStep(sessionId: string, step: number): Promise<void>;
  /** Только пульт: свежий список ответов шага с сервера (перед подсчётом очков). */
  list(sessionId: string, step: number): Promise<Answer[]>;
}

export type HardwareBuzzResult = "sent" | "duplicate" | "rejected";

/** Ответ сервера на действие ведущего в командном лобби (ТЗ 13.2): только id, без имён. */
export interface TeamFormationResult {
  revision: number;
  /** Игрок → команда. */
  assigned?: Record<string, string>;
  /** Не хватило мест. */
  rest?: string[];
  skippedOffline?: string[];
  skippedExcluded?: string[];
  /** Отмеченные «не на связи», которые не подошли (уже в команде или не из этой игры). */
  ignored?: string[];
  /** Созданные распределением команды: капитан и «не хотел быть капитаном». */
  teams?: Array<{ id: string; captain: string; unwilling: boolean }>;
}

/**
 * Управляемое командное лобби (docs/TEAM_LOBBY_AND_COLLABORATION_TZ_2026-11-22.md) — только свой сервер. Действия ведущего
 * несут `expectedRevision` (настройки, которые видел пульт): игра ушла вперёд — `formation-changed`, пульт берёт свежее.
 * Повтор после обрыва связи идёт с тем же `actionId` — сервер не перемешивает людей второй раз.
 */
export interface TeamSuggestionsRepository {
  submit(sessionId: string, step: number, startedAt: number | null, value: SuggestionValue): Promise<void>;
  getOwn(sessionId: string, step: number): Promise<SuggestionValue | null>;
  watch(sessionId: string, step: number, teamId: string | null, onValue: (value: TeamSuggestions) => void, onError: (error: Error) => void): Unsubscribe;
}

export interface TeamLobbyRepository {
  /** Общее лобби: карточки команд и счётчики; у пульта — с исключёнными. `null` — лобби вернули в прежнее. */
  watch(sessionId: string, onChange: (lobby: TeamLobbyPublic | null) => void, onError: (error: Error) => void): Unsubscribe;
  /** Лобби глазами этого устройства (своя команда, капитанство). */
  get(sessionId: string): Promise<TeamLobbySnapshot | null>;
  settings(
    sessionId: string,
    expectedRevision: number,
    settings: { mode: TeamFormationMode | "legacy"; teamCount?: number; maxMembers?: number },
  ): Promise<TeamFormationResult>;
  /** Исключить игрока из распределения или вернуть (значение, а не переключение). Возвращает весь список. */
  exclude(sessionId: string, pid: string, excluded: boolean): Promise<string[]>;
  distribute(sessionId: string, expectedRevision: number, includeOffline: string[]): Promise<TeamFormationResult>;
  autoAssign(sessionId: string, expectedRevision: number, includeOffline: string[]): Promise<TeamFormationResult>;
  reset(sessionId: string, expectedRevision: number): Promise<TeamFormationResult>;
  /** Перевести игрока в команду (`null` — без команды). */
  move(sessionId: string, pid: string, teamId: string | null, expectedRevision: number): Promise<TeamFormationResult>;
  /** Новая команда с капитаном из ожидающих. */
  addTeam(sessionId: string, expectedRevision: number, captainPid: string, name?: string): Promise<TeamFormationResult>;
  /** Телефон: выйти из своей команды («Гости сами», лобби). */
  leave(sessionId: string, pid: string): Promise<void>;
  /** Телефон: «Не хочу быть капитаном». */
  captainPreference(sessionId: string, pid: string, noCaptain: boolean): Promise<void>;
  /** Название команды: капитан в лобби или ведущий. */
  renameTeam(sessionId: string, teamId: string, name: string): Promise<void>;
}

/** Физические кнопки — только свой сервер и только пульт ведущего. */
export interface HardwareRepository {
  list(sessionId: string): Promise<HardwareBinding[]>;
  save(sessionId: string, binding: HardwareBinding): Promise<HardwareBinding>;
  remove(sessionId: string, bindingId: string): Promise<void>;
  buzz(sessionId: string, bindingId: string, eventId: string): Promise<HardwareBuzzResult>;
}

/** Часы сервера: синхронный таймер на экране зала, пульте и телефонах. */
export interface ClockService {
  /** На сколько миллисекунд часы сервера впереди часов устройства (0, пока не измерено). */
  offset(): number;
  /**
   * Измеряет смещение один раз за загрузку страницы (одна запись и одно чтение). `maxAgeMs` — только свой сервер: последний замер
   * старше — измерить заново («Игры Матрёшки»: телефон сверяет часы раз в 2 минуты, окно «Замри!» — 0,3 с).
   */
  sync(options?: { maxAgeMs?: number }): Promise<number>;
}

/**
 * Предложения в библиотеку (CLAUDE.md, раздел 3). Есть только на своём сервере; у Firebase —
 * null, кнопки не показываются.
 */
/**
 * Экран зала ↔ пульт: «на связи, звук разрешён» — только свой сервер. У Firebase — null, пульт
 * строку про экран не показывает.
 */
export interface ScreenStatusRepository {
  /** `pultQuiet` — пульт этой игры не открыт дольше 30 с (паспорт общей части, Н-5). */
  report(sessionId: string, report: ScreenReport): Promise<{ pultQuiet: boolean }>;
  /** Только ведущий сессии; null — экран давно не сообщал о себе. */
  get(sessionId: string): Promise<ScreenStatus | null>;
}

/**
 * «Помощь зала» по QR: гость голосует, не входя в игру; пульт забирает счёт и пишет проценты на
 * экран. Только свой сервер; у Firebase — null (QR не показывается, голосуют только телефоны игры).
 */
export interface AudienceRepository {
  /** "rejected" — голосование уже закрыто или шаг сменился. */
  vote(sessionId: string, step: number, choice: number): Promise<"ok" | "rejected">;
  /** Только ведущий сессии: голоса текущего голосования по вариантам. */
  counts(sessionId: string): Promise<{ step: number | null; counts: number[] }>;
}

/** «Команда JoyRest»: карточки ведущих — только свой сервер (CLAUDE.md, раздел 3). */
export interface TeamRepository {
  list(): Promise<TeamMember[]>;
  setBio(bio: string): Promise<void>;
  upload(kind: "avatar" | "cover", image: Blob, width: number, height: number): Promise<void>;
  remove(kind: "avatar" | "cover"): Promise<void>;
  /** Адрес картинки карточки (с отпечатком — кэш браузера на год). */
  imageUrl(uid: string, kind: "avatar" | "cover", sha: string): string;
}

/**
 * Календарь команды (CLAUDE.md, раздел 3, «Календарь») — только свой сервер; у Firebase — null.
 * Записи с id от браузера: повтор после обрыва — та же запись.
 */
export interface CalendarRepository {
  /** Свои записи за период (с прошлым днём — вечер за полночь). */
  mine(from: string, to: string): Promise<AvailabilityEntry[]>;
  /** Только владелец: вся команда и её записи. */
  team(from: string, to: string): Promise<{ members: CalendarMember[]; entries: AvailabilityEntry[] }>;
  teamStatus(): Promise<TeamStatusRow[]>;
  /** Своя отметка «свободен» или «занят» (новая или правка). */
  save(entry: { id: string; day: string; start: number; end: number; kind: "free" | "busy"; note: string }): Promise<AvailabilityEntry>;
  /** Владелец закрепляет время за человеком. */
  book(entry: { id: string; uid: string; day: string; start: number; end: number; note: string }): Promise<AvailabilityEntry>;
  remove(id: string): Promise<void>;
}

/**
 * Планировщик мероприятий (CLAUDE.md, раздел 3, «Календарь») — только свой сервер; у Firebase — null.
 * Владелец видит и правит все, ведущий — только свои (без правки).
 */
export interface EventsRepository {
  /** Мероприятия за период (окно до 62 дней, с прошлым днём), вместе с отменёнными. */
  range(from: string, to: string): Promise<AgencyEvent[]>;
  /** Списки: предстоящие и идущие, архив (прошедшие), отменённые — до 300 последних. */
  list(scope: "upcoming" | "past" | "cancelled", options?: { hostId: string }): Promise<AgencyEvent[]>;
  /** Владелец: новое мероприятие или правка (id от браузера — повтор та же запись). */
  /** `expect` — версия, с которой открыли форму правки: мероприятие за это время изменил другой — ошибка `changed`. */
  /** `prepaid` — галочка «Предоплата внесена» (новое мероприятие без неё сервер не запишет), `price` — стоимость по расчёту. */
  save(event: Omit<AgencyEvent, "hostName" | "cancelled" | "held" | "updatedAt"> & { expect?: number; prepaid?: boolean }): Promise<AgencyEvent>;
  /** Итоги: все мероприятия периода до 370 дней (только владелец). */
  period(from: string, to: string): Promise<AgencyEvent[]>;
  /** «Проведено» (true), «Не состоялось» (false), снять отметку (null) — после начала. */
  setHeld(id: string, held: boolean | null): Promise<AgencyEvent>;
  /** «Принял, готовлюсь» — ведущий этого мероприятия; `rev` — версия программы, которую он видел (поменяли — `changed`). */
  accept(id: string, rev: number): Promise<AgencyEvent>;
  /** Отменить. `client: "lost"` — клиент отказался (в «Клиентах» — «Отказ»); без него — перенос, клиент остаётся «Клиентом». */
  cancel(id: string, client?: "lost"): Promise<AgencyEvent>;
  restore(id: string): Promise<AgencyEvent>;
  /** «Забрать себе»: мероприятие ведёт (правит) теперь этот человек; прежнему — в колокольчик. */
  take(id: string): Promise<AgencyEvent>;
  /** «Не смогу провести» — ведущий этого мероприятия; тому, кто ведёт заявку, и владельцу — срочно. */
  decline(id: string, reason: string): Promise<AgencyEvent>;
  /** После «Проведено»: остаток на месте получен — да, нет, частично (`amount` — сколько получили). */
  rest(id: string, rest: "yes" | "no" | "part", amount?: number | null): Promise<AgencyEvent>;
  /** «Созвонились с клиентом» перед мероприятием (false — снять). */
  called(id: string, called: boolean): Promise<AgencyEvent>;
  /** Отзыв после «Проведено»: попросили, получен или снять (""). */
  review(id: string, review: "asked" | "got" | ""): Promise<AgencyEvent>;
  /** Доплата за продление: сколько получили (0 — продления не было), null — снять. */
  overtime(id: string, amount: number | null): Promise<AgencyEvent>;
  /** История мероприятия: кто и когда что сделал, новые сверху. */
  log(id: string): Promise<EventLogLine[]>;
  /** «Активные заказы» (владелец и менеджер по продажам): мероприятия и клиенты в переговорах одним ответом. */
  orders(): Promise<OrdersBoard>;
  /** «Вернуть предоплату»: клиент отказался не позже чем за 48 часов — мероприятие закрыто, владельцу — вернуть 2 000 ₽. */
  refund(id: string): Promise<AgencyEvent>;
  /** «Отметить: вернул» — владелец вернул предоплату клиенту. */
  refundDone(id: string): Promise<AgencyEvent>;
  /** Удалить навсегда — только отменённое. */
  remove(id: string): Promise<void>;
  /** Файл .ics одного мероприятия («Добавить в календарь телефона») — адрес для ссылки. */
  icsUrl(id: string): string;
  /** Секретная ссылка подписки на свои мероприятия (телефон обновляет календарь сам). */
  feed(): Promise<string>;
  /** Новая ссылка подписки — старая перестаёт работать. */
  resetFeed(): Promise<string>;
}

/** Журнал действий студии для владельца на своём сервере. */
export interface ActivityRepository {
  load(filters: URLSearchParams): Promise<ActivityPage>;
}

/** Колокольчик уведомлений студии (только свой сервер). */
export interface NoticesRepository {
  load(): Promise<NoticesState>;
  /** Открыл колокольчик — пришедшее до этого прочитано. */
  markSeen(): Promise<void>;
  setHidden(notice: Pick<Notice, "id" | "at">, hidden: boolean): Promise<NoticesState>;
}

/** База клиентов — только свой сервер. */
export interface ClientsRepository {
  list(archived: boolean): Promise<ClientRecord[]>;
  get(id: string): Promise<ClientDetails>;
  /** Новый клиент вручную или правка (id от браузера). Тот же телефон у другого клиента — 409. */
  save(client: {
    id: string;
    name: string;
    phone: string;
    links: string[];
    status: ClientRecord["status"];
    marketing: ClientRecord["marketing"];
    notes: string;
    origin?: string;
    /** Способ связи: telegram, whatsapp, call или пусто; не прислали — не трогаем. */
    contact?: string;
    /** Только для нового клиента: что хочет («Свадьба, 12 июня, 60 гостей») — первая запись истории. */
    request?: string;
    expect?: number;
  }): Promise<ClientDetails>;
  /** Только статус (одним касанием): заметку и контакты не трогает. В историю — «В работе · имя». */
  setStatus(id: string, status: ClientRecord["status"]): Promise<ClientDetails>;
  /**
   * Только заметка: `base` — текст, с которого начали править. Заметку за это время изменил другой человек —
   * ошибка `failed-precondition`, ничего не записано.
   */
  saveNotes(id: string, notes: string, base: string): Promise<ClientDetails>;
  /**
   * Рассылка прежним клиентам (только владелец): `sent` — написали (`at` — когда, для переноса отметки с телефона) или
   * снять отметку; `fail` — куда сообщение не дошло, `unfail` — снять «не получилось». Карточку клиента не меняет.
   */
  outreach(id: string, mark: OutreachMark): Promise<ClientDetails>;
  archive(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  /** «Забрать себе»: клиента и его будущие мероприятия ведёт теперь этот человек; прежнему — в колокольчик. */
  take(id: string): Promise<ClientDetails>;
  /** «Следующий шаг» и его день (YYYY-MM-DD или пусто): в этот день — напоминание тому, кто ведёт клиента. */
  setNext(id: string, text: string, day: string): Promise<ClientDetails>;
  /** Адрес выгрузки CSV: только согласившиеся на рассылку или все. */
  exportUrl(all: boolean): string;
  /** Ответы на новые заявки за период (дни по Москве, окно до 370 дней): сколько ждали и кто взял. */
  responses(from: string, to: string): Promise<ClientResponse[]>;
  /** «Данные по номеру»: всё по телефону, нику или почте человека. Непонятный запрос — 400 invalid-argument. */
  findContact(query: string): Promise<ContactMatches>;
  /**
   * Удалить навсегда всё по этому человеку: клиента с историей, заявки на подбор; в мероприятиях —
   * имя и телефон клиента, у площадок — контактное лицо (сами мероприятия и площадки остаются).
   */
  eraseContact(query: string): Promise<EraseReport>;
}

/** Telegram для уведомлений о мероприятиях — только свой сервер; у Firebase — null. */
export interface TelegramRepository {
  status(): Promise<TelegramStatus>;
  /** Одноразовая ссылка на бота: открыть в Telegram и нажать «Старт». */
  link(): Promise<{ url: string }>;
  unlink(): Promise<void>;
  /** Только владелец: бот на связи? */
  health(): Promise<TelegramHealth>;
}

/** Музыка ведущих и общая музыкальная библиотека — только свой сервер (CLAUDE.md, раздел 7). */
/** Созданные папки «Музыки»: свои и общие (папки, где уже лежат треки, видны и по самим трекам). */
export interface TrackFolders {
  mine: string[];
  library: string[];
}

/** Сколько места занимает своя музыка ведущего и сколько можно (файл считается один раз, общая музыка — нет). */
export interface TrackUsage {
  usedBytes: number;
  limitBytes: number;
}

export interface TracksRepository {
  /** Свои треки и общая библиотека (только загруженные), сколько места занято. */
  list(): Promise<{ mine: Track[]; library: Track[]; folders?: TrackFolders; usage?: TrackUsage }>;
  /** Папки «Музыки»: создать (можно пустую), переименовать (треки переезжают), удалить (треки остаются без папки). */
  createFolder(scope: "personal" | "agency", name: string): Promise<TrackFolders>;
  renameFolder(scope: "personal" | "agency", from: string, to: string): Promise<TrackFolders>;
  deleteFolder(scope: "personal" | "agency", name: string): Promise<TrackFolders>;
  /** Своя папка целиком — на проверку в общую (сколько треков отправлено). */
  shareFolder(name: string): Promise<number>;
  /** Общая папка целиком — себе: личные копии треков в папке с тем же названием. */
  takeFolder(name: string): Promise<TrackFolders>;
  /** Предложенные в общую, ждут проверки (admin). */
  listPending(): Promise<Track[]>;
  /** Описание трека; файл — следующим шагом (`upload`). id создаёт браузер. */
  create(input: TrackInput): Promise<Track>;
  upload(id: string, file: Blob, durationMs: number | null): Promise<Track>;
  update(id: string, patch: { title?: string; category?: TrackCategory; clip?: TrackClip; licenseNote?: string; folder?: string }): Promise<Track>;
  remove(id: string): Promise<void>;
  share(id: string): Promise<Track>;
  accept(id: string): Promise<Track>;
  reject(id: string, reason: string): Promise<Track>;
  /** Файл трека (экран зала, прослушивание); нет — null. */
  file(id: string): Promise<Blob | null>;
  /**
   * Адрес файла для `<audio src>`: прослушивание в студии начинается сразу по касанию (iPhone
   * не даёт включить звук, если между касанием и play() было ожидание загрузки).
   */
  fileUrl(id: string): string;
}

/** Фотоотчёт мероприятия: до 3 общих фото на игру с пульта (только свой сервер). */
export interface EventPhotosRepository {
  list(sessionId: string): Promise<EventPhoto[]>;
  save(sessionId: string, slot: number, image: Blob, width: number, height: number): Promise<EventPhoto>;
  remove(sessionId: string, slot: number): Promise<void>;
  /** Студия: ведущему — свои мероприятия, владельцу — все. */
  all(): Promise<EventPhoto[]>;
}

/** Оформления заказчиков: логотип и цвета для запуска (только свой сервер). */
export interface BrandingsRepository {
  list(): Promise<SavedBranding[]>;
  /** Новое или правка (id от браузера). */
  save(branding: Omit<SavedBranding, "updatedAt">): Promise<SavedBranding>;
  remove(id: string): Promise<void>;
  /** Логотип (уже сжатый) — ответ: отпечаток файла для `logo`. */
  uploadLogo(image: Blob): Promise<string>;
  /** Адрес картинки логотипа. */
  logoUrl(sha: string): string;
}

/** Показы ведущего: фото и страницы PDF на весь экран зала (только свой сервер). */
export interface DecksRepository {
  list(): Promise<Deck[]>;
  /** Новый или правка (id от браузера): название, страницы по порядку. */
  save(deck: Omit<Deck, "updatedAt">): Promise<Deck>;
  remove(id: string): Promise<void>;
  /** Готовая страница (WebP/JPEG до 1920 px) — её запись для показа. */
  uploadPage(image: Blob, width: number, height: number): Promise<DeckPage>;
  pageUrl(sha: string): string;
}

/** Рисунки гостей «Аквариума и Ёлки»: раскраска с телефона → файл на сервере (только свой сервер). */
export interface DrawingsRepository {
  /** Раскраска (WebP/JPEG до 60 КБ) в идущую игру — отпечаток файла. */
  upload(sessionId: string, image: Blob): Promise<string>;
  /** Адрес картинки рисунка (экран зала, пульт). */
  url(sha: string): string;
}

/** «Опрос гостей заранее» для «Что скажет большинство» (только свой сервер). */
export interface PollsRepository {
  /** Анкета для гостя без входа; null — опроса нет. */
  form(id: string): Promise<PollForm | null>;
  /** Ответы гостя: id ответившего создаёт браузер (повтор — та же запись), `website` — ловушка для ботов. */
  submit(input: { pollId: string; respondentId: string; answers: Record<string, string>; website: string }): Promise<void>;
  /** Опрос с ответами — владельцу игры и admin; null — нет такого. */
  get(id: string): Promise<PollSummary | null>;
  /** Новый или правка (id от браузера): вопросы, открыт ли приём, объединения и подписи групп. */
  save(poll: { id: string; gameId: string; title: string; questions: PollForm["questions"]; open: boolean; edits: PollSummary["edits"] }): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Конец игры: чаевые ведущему, отзывы гостей (только свой сервер). */
export interface FinaleRepository {
  get(sessionId: string): Promise<Finale>;
  review(input: { sessionId: string; rating: number; text: string; name: string; consent: boolean }): Promise<void>;
  /** Ведущему — отзывы о своих мероприятиях, владельцу — все. */
  listReviews(): Promise<GuestReview[]>;
  setReviewStatus(id: string, status: ReviewStatus): Promise<void>;
  /** Владелец: удалить отзыв навсегда (только сам отзыв). */
  deleteReview(id: string): Promise<void>;
  getTips(): Promise<string>;
  setTips(url: string): Promise<string>;
}

export interface VideosRepository {
  /** Все видео JoyRest (загруженные; у загружающих — и недогруженные), сколько места заняли все видео. */
  /** `usage` — место ведущего под музыку и видео (у владельца и заместителя его нет: общая библиотека без лимита). */
  list(): Promise<{ videos: LibraryVideo[]; usedBytes: number; folders?: string[]; usage?: TrackUsage }>;
  /**
   * Загрузить файл частями (видео большое, связь на площадке плохая): обрыв — повтор с того же места; тот же id
   * и тот же файл после закрытия вкладки — дозагрузка. `onProgress` — сколько байт уже на сервере.
   */
  upload(input: { id: string; title: string; folder: string; file: Blob; durationMs: number | null }, onProgress?: (received: number, size: number) => void, signal?: AbortSignal): Promise<LibraryVideo>;
  update(id: string, patch: { title?: string; folder?: string }): Promise<LibraryVideo>;
  remove(id: string): Promise<void>;
  /** Папки (как у «Музыки»): создать пустую, переименовать (видео переезжают), удалить (видео остаются без папки). Ответ — все папки. */
  createFolder(name: string): Promise<string[]>;
  renameFolder(from: string, to: string): Promise<string[]>;
  deleteFolder(name: string): Promise<string[]>;
  /** Адрес файла для `<video src>` (браузер берёт его частями). */
  fileUrl(id: string): string;
}

export interface ProposalsRepository {
  /** Ведущий предлагает свою личную игру; пока предложение ждёт — возвращается оно же. */
  propose(gameId: string): Promise<LibraryProposal>;
  /** Свои предложения, новые сверху. */
  listMine(): Promise<LibraryProposal[]>;
  /** Только admin: ждут решения, старые сверху. */
  listPending(): Promise<LibraryProposal[]>;
  accept(proposalId: string): Promise<LibraryProposal>;
  reject(proposalId: string, reason: string): Promise<LibraryProposal>;
}

/**
 * Квалификация, стаж и баллы ведущих (только admin, только свой сервер; у Firebase — null).
 * Сумма баллов приходит в listHosts (HostAccount.points).
 */
export interface StaffRepository {
  profiles(): Promise<StaffDirectory>;
  saveProfile(uid: string, profile: AgencyStaffProfile): Promise<AgencyStaffProfile>;
  saveStyle(name: string, id?: string): Promise<StaffStyle>;
  /** experienceSince — «ГГГГ-ММ-ДД» или null (с даты добавления). */
  setLevel(uid: string, level: HostLevel | null, experienceSince: string | null): Promise<void>;
  listPoints(uid: string): Promise<{ total: number; items: PointsEntry[] }>;
  /** Шаг 0,5, от −100 до 100, комментарий обязателен. */
  addPoints(uid: string, points: number, reason: string): Promise<void>;
}

export interface FinanceRepository {
  context(): Promise<{ catalog: FinanceCatalog; people: FinanceStaff[] }>;
  events(q: string): Promise<FinanceEventSummary[]>;
  event(id: string): Promise<FinanceEventSeed>;
  quotes(selections: PriceSelection[]): Promise<Array<PriceQuote | null>>;
  list(q: string, skip: number): Promise<{ drafts: FinanceDraftSummary[]; more: boolean }>;
  get(id: string): Promise<FinanceDraft>;
  save(id: string, revision: number, data: FinanceInput, status: FinanceStatus): Promise<FinanceDraft>;
  remove(id: string, revision: number): Promise<void>;
}

export interface ResultsRepository {
  /** Итоги по ссылке: открываются без входа. */
  get(resultId: string): Promise<GameResult | null>;
  /** История ведущего, новые сверху. */
  listByHost(hostId: string): Promise<GameResult[]>;
}

/**
 * База площадок (CLAUDE.md, «База площадок») — только свой сервер. Анкеты площадки и клиента
 * открываются без входа (если владелец их включил), кабинет — владельцу и ведущим с доступом,
 * предложение клиенту — по ссылке без входа.
 */
export interface VenuesRepository {
  /** Принимаются ли анкеты без входа (`sudo joyrest venues on`). */
  formsOpen(): Promise<boolean>;
  /**
   * Анкета площадки и её файлы. id создаёт браузер: повтор после обрыва — та же анкета.
   * Возвращает, сколько файлов не загрузилось (анкета при этом уже у нас).
   */
  submitVenue(
    input: { id: string; from: string | null; data: VenueData; files: VenueUpload[]; website: string },
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ failedFiles: number }>;
  /** Заявка клиента; ответ — её номер. */
  submitRequest(input: { id: string; from: string | null; data: RequestData; website: string }): Promise<number>;

  list(): Promise<VenueRecord[]>;
  get(id: string): Promise<VenueRecord>;
  /** Владелец заводит площадку сам: нужно только название. */
  create(data: VenueData): Promise<VenueRecord>;
  /** `expect` с `data` — версия анкеты, с которой начали править: её за это время изменил другой — ошибка `changed`. */
  update(id: string, patch: { data?: VenueData; status?: VenueStatus; rating?: number | null; notes?: string; expect?: number }): Promise<VenueRecord>;
  /** «Удалить» — в архив (не навсегда); `restore` возвращает из архива. */
  remove(id: string): Promise<void>;
  restore(id: string): Promise<VenueRecord>;
  uploadFile(id: string, file: VenueUpload): Promise<void>;
  removeFile(id: string, sha: string): Promise<void>;
  fileUrl(id: string, sha: string): string;

  listRequests(): Promise<VenueRequestRecord[]>;
  getRequest(id: string): Promise<VenueRequestRecord>;
  updateRequest(id: string, patch: { status?: RequestStatus; notes?: string; data?: RequestData }): Promise<VenueRequestRecord>;
  /** В архив (не навсегда). */
  removeRequest(id: string): Promise<void>;
  restoreRequest(id: string): Promise<VenueRequestRecord>;

  /** Предложение клиенту: сервер собирает снимок без адресов и контактов. */
  createOffer(input: { requestId: string | null; venueIds: string[]; comment: string }): Promise<PublicOffer>;
  listOffers(requestId: string): Promise<OfferSummary[]>;
  getOffer(id: string): Promise<PublicOffer>;
  offerPhotoUrl(offerId: string, sha: string): string;

  /** admin: открыть или закрыть ведущему базу площадок. */
  setAccess(uid: string, access: boolean): Promise<void>;
}

// ------------------------------------------------------------------ быстрый канал (комнаты)

export interface RoomSenderOptions {
  /** Как часто слать пачку, мс (по умолчанию 1000; сервер поправляет ответом `every`). */
  everyMs?: number;
  onReply?: (reply: RoomInputReply) => void;
  /** Настоящая ошибка (не игрок этой игры, игра завершена) — отправка остановлена. */
  onError?: (error: Error) => void;
}

/** Отправитель пачек одного телефона: копит события, раз в `every` шлёт пачку (пустая — «я на связи»). */
export interface RoomSender {
  /**
   * Событие в следующую пачку; `now` — сразу отдельным маленьким запросом (движения приборов «Бубликатора»); `beforeMs` —
   * событие случилось столько мс назад (нажатия, накопленные телефоном: `ago` — по первому из них).
   */
  push(event: RoomInputEvent, options?: { now?: boolean; beforeMs?: number }): void;
  /** Отправить накопленное сейчас (конец испытания); нечего — пустая пачка «я на связи». */
  flush(): void;
  stop(): void;
}

/**
 * Игровая комната быстрого канала (CLAUDE.md, «Быстрый канал (комнаты)»): пачки телефонов, команды пульта, потоки
 * «мой», «экран зала», «пульт». Только свой сервер: у Firebase-версии отвечает `unimplemented`.
 */
export interface RoomsRepository {
  sender(sessionId: string, options?: RoomSenderOptions): RoomSender;
  /**
   * Команда комнате (только ведущий): повтор после обрыва не выполнится дважды. `expect` — этап игры, который видел
   * ведущий (`moment` из сводки пульта): игра ушла дальше — отказ `failed-precondition` (второй пульт, двойное касание).
   */
  command(sessionId: string, cmd: string, args?: unknown, options?: { expect?: string }): Promise<unknown>;
  /**
   * Поток комнаты: сразу снимок, дальше события; обрыв — переподключение со свежим снимком. `take` — «Открыть здесь» после
   * «Открыто в другой вкладке» (`busy` / `replaced`): самый старый такой поток этого устройства закроется.
   */
  subscribe(
    sessionId: string,
    kind: RoomStreamKind,
    onEvent: (event: RoomStreamEvent) => void,
    onError: (error: Error) => void,
    options?: { take?: boolean },
  ): Unsubscribe;
}
