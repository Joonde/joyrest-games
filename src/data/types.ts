import type { EventProgram } from "../core/eventProgram";
/**
 * Типы данных платформы. Не зависят от Firebase: при переезде на свой сервер
 * меняется только реализация в src/data/, а эти типы остаются.
 * Время везде — миллисекунды с эпохи по часам сервера.
 */
import type { SavedBranding, SessionBranding } from "../core/branding";
import type { SessionProgram } from "../core/program";
import type { AnswerSource } from "../core/hardware";
import type { OfferData, RequestData, RequestStatus, VenueData, VenueFileKind, VenueStatus } from "../core/venues";

export type { SavedBranding, SessionBranding };

export type Role = "admin" | "host";

/** Квалификация ведущего (ставит владелец): Стажёр, Новичок, Ведущий, Топ-ведущий. */
export type HostLevel = "intern" | "novice" | "host" | "top";

/** Запись о баллах ведущего: за игру (начисляет сервер) или вручную владельцем. */
export interface PointsEntry {
  id: string;
  points: number;
  kind: "game" | "manual";
  reason: string;
  createdAt: number;
}

export interface UserProfile {
  uid: string;
  role: Role;
  name: string;
  /** Отключённый ведущий не может войти в студию и запускать сессии. */
  active: boolean;
  email: string;
  /**
   * Вошёл по временному паролю от администратора: сначала задаёт свой (/studio/password).
   * Есть только на своём сервере; у Firebase смена пароля добровольная.
   */
  mustChangePassword?: boolean;
  /** Свой сервер: квалификация (ставит владелец) и дата «опыт с» для стажа (мс). */
  level?: HostLevel | null;
  experienceSince?: number | null;
  /** Свой сервер: владелец открыл ведущему базу площадок и заявки клиентов. */
  venueAccess?: boolean;
  /** Свой сервер: профессия в команде (`src/core/professions.ts`); нет — ведущий. */
  profession?: string;
  /** Свой сервер: роль доступа помощника (`src/core/accessRoles.ts`); нет — без роли. */
  accessRole?: string | null;
}

/** Ведущий в списке администратора. */
export interface HostAccount extends UserProfile {
  createdAt: number | null;
  /** Свой сервер, только admin: сумма баллов ведущего. */
  points?: number;
}

/** Новый ведущий и его временный пароль: показывается администратору один раз. */
export interface CreatedHost {
  account: HostAccount;
  temporaryPassword: string;
}

/** Общая библиотека агентства или личные игры ведущего. */
export type GameScope = "agency" | "personal";

export type AgeRating = "0+" | "12+" | "18+";

export interface Game {
  id: string;
  scope: GameScope;
  ownerId: string;
  title: string;
  /** id механики из src/mechanics/registry.ts. */
  mechanic: string;
  themeId: string;
  ageRating: AgeRating;
  /** Режим участников по умолчанию: предлагается при запуске сессии. */
  playMode: PlayMode;
  /**
   * Содержимое игры; формат знает только механика. Картинок в нём нет — только их id
   * (документы games/{id}/media/{mediaId}, см. MediaRepository).
   */
  content: unknown;
  createdAt: number | null;
  updatedAt: number | null;
  /** Папка в «Моих играх» ('' или нет — без папки; только свой сервер). */
  folder?: string;
  /** Свой сервер: кто последним менял игру (uid) и его имя — «Эту игру сейчас правит …» в редакторе. */
  editedBy?: string;
  editedByName?: string;
}

export type NewGame = Omit<Game, "id" | "createdAt" | "updatedAt" | "editedBy" | "editedByName">;

/** Что можно менять в игре после создания. Область и владелец не меняются. */
export type GamePatch = Partial<Pick<Game, "title" | "themeId" | "ageRating" | "playMode" | "content" | "folder">>;

export type PlayMode = "solo" | "teams";

/**
 * Вариант картинки: `full` — для экрана зала (WebP до 1280 px, ~150 КБ),
 * `small` — уменьшенная для телефонов гостей в режиме «без экрана».
 */
export type MediaVariant = "full" | "small";

/** Картинка, уже сжатая на устройстве ведущего: оба варианта сразу. */
export interface MediaUpload {
  full: Blob;
  small: Blob;
  width: number;
  height: number;
  /** Чёткая для большого экрана (до 1920 px) — только свой сервер и только если исходник больше полной. */
  hd?: { blob: Blob; width: number; height: number };
}

/** Режимы проведения из раздела 4 CLAUDE.md. */
export type ScreenMode = "laptop" | "remote" | "none";

export type SessionPhase = "lobby" | "playing" | "finished";

/**
 * Этап шага: ready — ведущий ещё не показал вопрос; question — вопрос открыт и идёт
 * таймер, принимаются ответы; reveal — показан правильный ответ; board — таблица.
 */
/** Этап шага; "podium" — награждение после последнего шага (общий для всех механик). */
export type StepStage = "ready" | "question" | "reveal" | "board" | "podium";

export interface SessionState {
  phase: SessionPhase;
  step: number;
  /** Момент начала текущего шага (serverTimestamp), null — шаг ещё не начат. */
  startedAt: number | null;
  revealed: boolean;
  stage: StepStage;
  /** Сколько секунд после startedAt принимаются ответы; null — без ограничения. */
  timeLimit: number | null;
  /** Сколько ответов пришло на шаг: пульт обновляет счётчик не чаще раза в 2 секунды. */
  answered: number;
  /** Итоги шага для экрана и телефонов (распределение ответов и т. п.): формат знает механика. */
  result: unknown;
  /** Звук по кнопке ведущего: экран зала играет его, когда меняется id. */
  cue?: SoundCue | null;
  /** Фоновая музыка на экране зала: какой трек и играет ли. */
  music?: MusicState | null;
  /** Микшер: громкость музыки и эффектов (0–100), «без звука». */
  mix?: MixState | null;
  /** Слайд поверх экрана зала (заставка, правила, перерыв…); null — слайда нет. */
  slide?: SlideState | null;
  /** Команды: скрыть названия до представления и само представление по одной. */
  teams?: TeamsReveal | null;
  /** Таблица поверх игры по кнопке ведущего: общий счёт или счёт текущего раунда. */
  peek?: PeekView | null;
}

export type PeekView = "total" | "round";

export interface TeamsReveal {
  /** Названия команд скрыты: на экране и у других — «Команда 1» и звёздочки телефонов. */
  hidden: boolean;
  /** Представление команд: сколько уже показано (0 — первая); null — представления нет. */
  shown: number | null;
  /** Сколько телефонов в каждой команде (пишет пульт, пока названия скрыты). */
  sizes?: Record<string, number>;
}

export type SlideKind = "intro" | "rules" | "round" | "break" | "tech" | "join" | "award" | "thanks" | "custom" | "draw" | "image";

/** «Опрос гостей заранее» для «Что скажет большинство» (только свой сервер, `server/src/polls.ts`, логика — `src/core/polls.ts`). */
export interface PollQuestionRef {
  id: string;
  text: string;
}

/** Анкета опроса для гостя (без входа). */
export interface PollForm {
  id: string;
  title: string;
  questions: PollQuestionRef[];
  /** Приём ответов открыт. */
  open: boolean;
}

/** Опрос у ведущего: вопросы, его решения по группам и ответы гостей. */
export interface PollSummary extends PollForm {
  gameId: string;
  /** Сколько человек ответили (хотя бы на один вопрос). */
  respondents: number;
  /** Ответы гостей по вопросам (без имён: имя не спрашиваем). */
  responses: Record<string, string[]>;
  /** Объединения и подписи групп по вопросам. */
  edits: Record<string, { merges: Record<string, string>; labels: Record<string, string> }>;
}

/** Показ ведущего: фото и страницы PDF по порядку (только свой сервер, `server/src/decks.ts`). */
export interface DeckPage {
  sha: string;
  w: number;
  h: number;
  size: number;
}

export interface Deck {
  id: string;
  title: string;
  pages: DeckPage[];
  updatedAt: number;
}

/** Страница показа (фото или страница PDF) на весь экран зала: файл, следующий (экран грузит заранее), номер. */
export interface SlideMedia {
  deck: string;
  /** С нуля. */
  page: number;
  count: number;
  sha: string;
  next: string | null;
  w: number;
  h: number;
}

export interface SlideState {
  /** Новый id — новый показ (звук заставки играет один раз). */
  id: string;
  kind: SlideKind;
  title: string;
  text: string;
  /** Пункты (правила). */
  lines: string[];
  /** Конец перерыва по часам сервера; null — без обратного отсчёта. */
  endsAt: number | null;
  /** Слайд «image»: страница показа (фото, страница PDF). */
  media?: SlideMedia | null;
}

export interface MusicState {
  trackId: string;
  playing: boolean;
  /** Меняется при каждом новом запуске трека (с начала); пауза и продолжение его не меняют. */
  rev: string;
  /** Отрезок, громкость и затухание трека (из его настроек). */
  clip?: TrackClip;
}

/** Отрезок трека: секунды начала и конца (null — до конца), затухания в секундах, громкость 0–100. */
export interface TrackClip {
  start: number;
  end: number | null;
  fadeIn: number;
  fadeOut: number;
  volume: number;
}

export interface MixState {
  music: number;
  effects: number;
  muted: boolean;
}

// ---------- Музыка (только свой сервер, CLAUDE.md, раздел 7) ----------

export type TrackCategory = "music" | "lobby" | "background" | "contest" | "board" | "break" | "award" | "holiday";
export type TrackLicense = "pixabay" | "bought" | "own" | "other";
export type TrackShareStatus = "none" | "pending" | "accepted" | "rejected";

/** Конец игры: куда вести гостей — чаевые ведущему, отзыв, канал (решение владельца 15 октября 2026). */
export interface Finale {
  sessionId: string;
  hostName: string;
  gameTitle: string;
  /** Ссылка ведущего для чаевых (или владельца агентства); пусто — чаевых нет. */
  tipsUrl: string;
  /** Отзыв этого телефона, если уже оставлен. */
  myReview: { rating: number; text: string; name: string } | null;
}

/** Фото фотоотчёта мероприятия: до 3 на игру, `slot` 1–3. */
export interface EventPhoto {
  sessionId: string;
  slot: number;
  hostId: string;
  hostName: string;
  gameTitle: string;
  playedAt: number | null;
  width: number | null;
  height: number | null;
  createdAt: number;
  /** Адрес файла (с отпечатком — кэш на год). */
  url: string;
}

export type ReviewStatus = "new" | "published" | "hidden";

export interface GuestReview {
  id: string;
  sessionId: string;
  hostId: string;
  hostName: string;
  gameTitle: string;
  playedAt: number | null;
  rating: number;
  text: string;
  name: string;
  status: ReviewStatus;
  createdAt: number;
}

/**
 * Видео JoyRest на сервере (решение владельца 15 октября 2026): загружают владелец и заместитель, видят все,
 * ставят в игры с видео («Танцуй как звезда и Караоке на поле», «Танцевальный батл», музыкальное лото). Файл грузится
 * частями (`received` из `size`), `ready` — файл целиком на сервере.
 */
export interface LibraryVideo {
  id: string;
  title: string;
  folder: string;
  ownerId: string;
  ownerName: string;
  size: number;
  received: number;
  ready: boolean;
  durationMs: number | null;
  mime: string | null;
  createdAt: number;
}

export interface Track {
  id: string;
  ownerId: string;
  /** Имя владельца — в списке проверки у admin. */
  ownerName: string;
  scope: "personal" | "agency";
  title: string;
  category: TrackCategory;
  license: TrackLicense;
  licenseNote: string;
  /** Файл загружен — трек можно слушать и ставить. */
  ready: boolean;
  size: number;
  durationMs: number | null;
  shareStatus: TrackShareStatus;
  shareReason: string | null;
  createdAt: number;
  /** Отрезок, громкость и затухание на экране зала. */
  clip: TrackClip;
  /** Папка в «Музыке» ('' — без папки). */
  folder: string;
}

export interface TrackInput {
  id: string;
  scope: "personal" | "agency";
  title: string;
  category: TrackCategory;
  license: TrackLicense;
  licenseNote: string;
  /** Папка, в которую сразу кладём трек. */
  folder?: string;
}

/** Звуки кнопок пульта; "stop" — заглушить всё, что звучит. */
export type CueSound = "gong" | "drumroll" | "fanfare" | "applause" | "wrong" | "stop";

export interface SoundCue {
  id: string;
  sound: CueSound;
}

/**
 * Одна запись пульта: состояние шага и таблица лидеров меняются вместе.
 * `startedAt: "server"` — время ставит сервер.
 */
export interface SessionChange {
  state?: Partial<Omit<SessionState, "startedAt">> & { startedAt?: "server" | null };
  /** Запись участника целиком; null — убрать из таблицы. */
  leaderboard?: Record<string, LeaderboardEntry | null>;
  /**
   * Изменение — только если игра всё ещё там, где её видел пульт (иначе отказ `failed-precondition`):
   * отставший второй пульт или двойное касание не перескочат шаг и не перезапустят таймер.
   */
  expect?: ChangeExpect;
  /** Прибавить очки (±) к уже записанным — не затирает чужие одновременные правки. */
  addScore?: Record<string, number>;
  /** Новое имя в таблице, остальное в записи не трогается. */
  rename?: Record<string, string>;
  /**
   * Поля записи без очков (`last`, `move`, `race`, `roundBase`) — только у тех, кто уже в таблице. Очки при этом идут
   * прибавкой (`addScore`): одновременное «+10» со второго пульта не затирается, убранный участник не возвращается
   * (паспорт квиза, К-Н-3).
   */
  patch?: Record<string, LeaderboardPatch>;
}

export interface ChangeExpect {
  phase?: SessionPhase;
  step?: number;
  stage?: StepStage;
  /** Лимит, видимый пульту при паузе, может измениться со второго пульта. */
  timeLimit?: number | null;
  /**
   * Отпечаток `state.result`, который видел пульт (`resultKey`). Действия, которые меняют очки без
   * смены шага и этапа («Выполнено», «Неверно», переигровка ничьей), со второго пульта не повторятся.
   */
  result?: string;
  /**
   * id слайда, который должен быть на экране (null — слайда нет). Конец перерыва по времени с двух пультов: убирает
   * только тот, кто видел этот же слайд, — показанный вторым пультом другой слайд не исчезнет (повторная проверка QA
   * 22 октября 2026). Firebase-версия поле не проверяет.
   */
  slide?: string | null;
  /**
   * Ответы шага, по которым пульт посчитал очки (`answersMark`): запись проходит, только если на сервере на этом шаге
   * столько же ответов и последний пришёл тогда же. Пока пульт считал, пришёл ещё ответ — отказ, пульт берёт свежий
   * список и повторяет (паспорт общей части, Н-1). Firebase-версия и репетиция поле не проверяют.
   */
  answers?: AnswersMark;
}

/**
 * Отметка списка ответов шага: сколько ответов, время последнего (мс, часы сервера; null — ответов нет) и сумма времён
 * (каждое — по модулю `ANSWERS_SUM_MOD` из `core/session.ts`): ловит и ответ, заменённый другим с более ранним временем.
 */
export interface AnswersMark {
  step: number;
  count: number;
  last: number | null;
  sum: number;
}

export type ParticipantKind = "player" | "team";

export interface LeaderboardEntry {
  name: string;
  kind: ParticipantKind;
  score: number;
  /** Только у команд: порядковый номер цвета команды из темы. */
  colorIndex?: number;
  /** Очки за последний показанный ответ (для «+100» на экране и телефоне). */
  last?: number;
  /** Только у команд: кто сейчас капитан (телефоны узнают это из документа сессии). */
  captainUid?: string;
  /** Очки на старте текущего раунда: очки раунда = score − roundBase. */
  roundBase?: number;
  /** На сколько мест поднялся после последнего показанного ответа (−1 — опустился). */
  move?: number;
  /** Гонка «Кто быстрее»: сколько делений пройдено к финишу (угаданные треки, супер-трек — больше). */
  race?: number;
  /**
   * Общее место с другими записями (id «головы»: у «Бубликатора» — команда экипажа, в который влили эту команду). Записи одной
   * группы — одно место, и места считаются по группам: экипажи 1200 (две команды) и 800 — места 1, 1, 2, а не 1, 1, 3
   * (решение владельца 13 ноября 2026). Нет — запись сама себе группа (как раньше).
   */
  group?: string;
}

/** Ключ — id участника (игрока или команды). */
export type Leaderboard = Record<string, LeaderboardEntry>;

/** Поля записи таблицы, которые механика меняет без очков: «+100», стрелка места, деления гонки, старт раунда. */
export type LeaderboardPatch = Partial<Pick<LeaderboardEntry, "last" | "move" | "race" | "roundBase">>;

export interface Session {
  id: string;
  code: string;
  hostId: string;
  /** Из какой игры запущена сессия (для истории); null — пустая сессия. */
  gameId: string | null;
  gameTitle: string;
  /** id механики из src/mechanics/registry.ts; null — пустая сессия без игры. */
  mechanic: string | null;
  gameSnapshot: unknown;
  themeId: string;
  playMode: PlayMode;
  screenMode: ScreenMode;
  state: SessionState;
  leaderboard: Leaderboard;
  createdAt: number | null;
  /** Свой сервер: начало вечера — первый гость или «Начать игру» (по часам сервера). */
  eventStartedAt?: number | null;
  /** Свой сервер: мероприятие из блоков — один код на весь вечер (`src/core/program.ts`). */
  program?: SessionProgram | null;
  /** Свой сервер: оформление под заказчика — логотип и цвета (`src/core/branding.ts`). */
  branding?: SessionBranding | null;
  /**
   * Свой сервер, режим команд: управляемое командное лобби (`src/core/teamFormation.ts`). Нет или null — прежнее лобби
   * (legacy). Здесь — без списка исключённых: его видит только пульт (`TeamLobbyPublic`).
   */
  teamFormation?: TeamFormation | null;
}

export interface Participant {
  id: string;
  name: string;
  kind: ParticipantKind;
  /** Для телефона в режиме teams — команда, к которой он подключён. */
  teamId: string | null;
  /** Кто отвечает за участника: сам игрок или капитан команды. */
  captainUid: string;
  joinedAt?: number | null;
  /** Последний сигнал «я на связи» от телефона капитана. */
  seenAt?: number | null;
  /** Управляемое командное лобби: гость отметил «Не хочу быть капитаном» (видят пульт и сам гость). */
  noCaptain?: boolean;
}

// ------------------------------------------------------------ командное лобби (свой сервер)
// docs/TEAM_LOBBY_AND_COLLABORATION_TZ_2026-11-22.md: как собираются команды. Логика — `src/core/teamFormation.ts`.

/** «Сами» — гости создают команды и вступают; «Случайно» — ведущий делит всех на связи. */
export type TeamFormationMode = "self" | "randomTeams" | "randomCaptains";

export interface TeamFormation {
  mode: TeamFormationMode;
  /** «Сами» — сколько команд можно создать; «Случайно» — сколько команд создаётся. */
  teamCount: number;
  /** Наибольшее число телефонов в команде, вместе с капитаном. */
  maxMembers: number;
  /** Растёт от каждой настройки и каждого действия ведущего, меняющего составы. */
  revision: number;
  /** Случайное распределение уже прошло (до «Сбросить команды»). */
  distributed: boolean;
  /** Кого ведущий исключил из распределения — только пульту. */
  excluded?: string[];
}

export interface PublicLobbyTeam {
  id: string;
  name: string;
  memberCount: number;
  captainName: string | null;
}

/** Общая часть лобби: одинакова для всех телефонов (поток `/api/stream/team-lobby/:id`). */
export interface TeamLobbyPublic {
  formation: TeamFormation;
  teams: PublicLobbyTeam[];
  /** Игроков с телефонами. */
  joinedCount: number;
  /** Из них на связи. */
  onlineCount: number;
  /** Без команды. */
  waitingCount: number;
}

/** Лобби глазами одного телефона: плюс своё положение и состав только своей команды. */
export interface TeamLobbySnapshot extends TeamLobbyPublic {
  me: { teamId: string | null; isCaptain: boolean; noCaptain: boolean } | null;
  ownTeamMembers?: Array<{ name: string; isCaptain: boolean; online: boolean }>;
}

// ------------------------------------------------------------ быстрый канал (комнаты)
// CLAUDE.md, «Быстрый канал (комнаты)»: игры с непрерывными нажатиями идут через игровую комнату в памяти сервера.

/** Событие телефона в пачке: `t` — вид события, `ago` — сколько мс назад оно случилось (сервер верит не дальше 4 с). */
export interface RoomInputEvent {
  t: string;
  ago?: number;
  [field: string]: unknown;
}

/** Ответ сервера на пачку: часы сервера, как часто слать пачки, пауза, сколько событий срезал лимит, повтор ли. */
export interface RoomInputReply {
  at: number;
  every: number;
  paused: boolean;
  dropped: number;
  dup: boolean;
  /** Номер пачки слишком старый — сервер уже не знает, была ли она: события не учтены (не «доставлено»). */
  stale: boolean;
}

/** Задержка общего цикла комнат на сервере (последняя и худшая за 10 с), мс. */
export interface RoomLoopStats {
  lagMs: number;
  maxLagMs: number;
  /** Память процесса app, МБ (rss) — для нагрузочной проверки. */
  memoryMb: number;
}

export interface RoomOfflinePlayer {
  pid: string;
  name: string;
}

/** Какой поток комнаты: личный телефона, экрана зала или пульта. */
export type RoomStreamKind = "me" | "screen" | "host";

/** Событие потока комнаты (`GET /api/stream/room/:id/me|screen|host`); `at` — часы сервера. */
export type RoomStreamEvent =
  | { type: "snapshot"; at: number; paused: boolean; every: number; offlineMs: number; data: unknown }
  | { type: "event"; at: number; data: unknown }
  | { type: "room"; at: number; paused: boolean }
  /**
   * Сводка экрана: при переменах не чаще `screenHz`, без перемен — раз в секунду. Снимок это или перемена, экран решает сам по
   * непрерывности (`at` подряд без разрыва больше 3 с и сводка не опоздала больше чем на 2,5 с; аудит 2c, второй круг).
   */
  | { type: "screen"; at: number; version: number; paused: boolean; players: number; online: number; data: unknown }
  | {
      type: "host";
      at: number;
      version: number;
      /** Этап игры: команда с `expect` другого этапа не выполняется (второй пульт, двойное касание). */
      moment: string;
      paused: boolean;
      restored: boolean;
      players: number;
      online: number;
      offline: RoomOfflinePlayer[];
      loop: RoomLoopStats;
      data: unknown;
    }
  | { type: "closed"; at: number; reason: RoomClosedReason };

/**
 * Почему поток комнаты закрыт: `finished` — сессию завершили; `unloaded` — комнату выгрузили или сервер
 * останавливается (переподключиться); `removed` — участника убрали или за него вошёл другой телефон (не переподключаться
 * этим устройством); `replaced` — это устройство открыло такой же поток в четвёртый раз, старый закрыт (не переподключаться
 * самому: «Открыто в другой вкладке — Открыть здесь»); `busy` — у устройства уже три таких потока, а «Открыть здесь» не
 * нажимали (тот же экран «Открыто в другой вкладке»; «Открыть здесь» — подписка с `take`); `abandoned` — в комнате 12 часов
 * не было игры и пульт ничего не делал (экран — «Ждём ведущего»; клиент раз в минуту пробует снова; поднимает её пачка с
 * событиями, команда или действие пульта).
 */
export type RoomClosedReason = "finished" | "unloaded" | "removed" | "replaced" | "busy" | "abandoned";

export interface Answer {
  id: string;
  step: number;
  pid: string;
  uid: string;
  value: unknown;
  submittedAt: number | null;
  /** Источник ответа: телефон или физическая кнопка (у старых записей — phone). */
  source?: AnswerSource;
  /** Подпись принятого нажатия в управляемом лобби. */
  buzzAuthor?: string;
}

export interface NewSessionOptions {
  /**
   * id сессии от браузера (только свой сервер): форма запуска держит его, пока она открыта, — повтор «Создать сессию»
   * после обрыва связи возвращает ту же сессию, а не создаёт вторую. Firebase-версия его не использует.
   */
  id?: string;
  gameId: string | null;
  gameTitle: string;
  playMode: PlayMode;
  screenMode: ScreenMode;
  themeId: string;
  mechanic: string | null;
  gameSnapshot: unknown;
  /** Мероприятие из блоков: игры вечера по порядку (сессия начинается с первой). Только свой сервер. */
  program?: { title: string; blocks: Array<{ title: string; mechanic: string; gameId: string; snapshot: unknown }> };
  /** Оформление под заказчика (только свой сервер). */
  branding?: SessionBranding | null;
  /** Управляемое командное лобби (только свой сервер, режим команд); нет — прежнее лобби. */
  teamFormation?: { mode: TeamFormationMode; teamCount: number; maxMembers: number } | null;
}

/** Строка итоговой таблицы: игрок (solo) или команда (teams). */
export interface ResultRow {
  name: string;
  score: number;
  colorIndex?: number;
  /** Общее место с другими строками (см. `LeaderboardEntry.group`). */
  group?: string;
}

/**
 * Компактные итоги прошедшей сессии для «Истории игр». Хранятся отдельно от сессии
 * (results/{sessionId}) и переживают автоочистку старых сессий.
 */
export interface GameResult {
  /** Совпадает с id сессии. */
  id: string;
  hostId: string;
  code: string;
  gameTitle: string;
  mechanic: string | null;
  themeId: string;
  playMode: PlayMode;
  /** Когда проходила игра (создание сессии). */
  playedAt: number | null;
  /** Сколько телефонов гостей подключилось. */
  participantsCount: number;
  /** По убыванию очков. */
  board: ResultRow[];
  /** Свой сервер: «Начать игру» и «Завершить игру» (сколько шла игра). */
  startedAt?: number | null;
  finishedAt?: number | null;
  /** Свой сервер: перерывы вечера (слайд «Перерыв»): сколько длились и сколько их было. */
  breaksMs?: number;
  breaksCount?: number;
}

/** Итог автоочистки старых сессий. */
export interface CleanupReport {
  deleted: number;
  /** Остались ещё старые сессии: очистка продолжится при следующем входе. */
  more: boolean;
}

export type Unsubscribe = () => void;

/** Предложение ведущего в общую библиотеку (только свой сервер). */
export type ProposalStatus = "pending" | "accepted" | "rejected";

export interface LibraryProposal {
  id: string;
  /** Личная игра ведущего. */
  gameId: string;
  hostId: string;
  hostName: string;
  /** Название на момент предложения. */
  title: string;
  status: ProposalStatus;
  /** Причина отказа (может не быть). */
  reason: string | null;
  /** Игра библиотеки после принятия. */
  libraryGameId: string | null;
  createdAt: number;
  decidedAt: number | null;
}

/**
 * Календарь команды (CLAUDE.md, раздел 3, «Календарь»): «свободен», «занят» — отмечает сам человек;
 * «мероприятие» — время, закреплённое за ним владельцем. Время — минуты от полуночи дня `day`
 * (конец до 06:00 следующего дня — до 1800).
 */
export type AvailabilityKind = "free" | "busy" | "booked";

export interface AvailabilityEntry {
  id: string;
  uid: string;
  /** «ГГГГ-ММ-ДД». */
  day: string;
  start: number;
  end: number;
  kind: AvailabilityKind;
  /** Заметка: «своё мероприятие», у закреплённого — что за мероприятие. */
  note: string;
}

/**
 * Мероприятие агентства (планировщик в календаре; только свой сервер). Имя и телефон клиента видят
 * владелец и ведущий этого мероприятия; в Telegram они не уходят.
 */
export interface AgencyEvent {
  id: string;
  hostId: string;
  hostName: string;
  /** «ГГГГ-ММ-ДД», время — минуты от полуночи (конец до 06:00 следующего дня). */
  day: string;
  start: number;
  end: number;
  clientName: string;
  clientPhone: string;
  /** Где писать клиенту: «telegram:@anna», «whatsapp», «email:a@b.ru», «call»; пусто — не указано (`parseContact`). */
  clientContact?: string;
  /** Что за мероприятие: «Свадьба», «Корпоратив»… */
  title: string;
  place: string;
  guests: number | null;
  note: string;
  cancelled: boolean;
  /** После начала: true — проведено, false — не состоялось, null — не отмечено. */
  held: boolean | null;
  /** Программа от менеджера: форматы, продление, допы (без цены); null — не указана. */
  program?: EventProgram | null;
  /** Ведущий нажал «Принял, готовлюсь» (мс); null — ещё нет. Снимается, когда меняют программу, ведущего, дату или время. */
  acceptedAt?: number | null;
  /** Номер версии программы для кнопки в Telegram: старая кнопка после правки не засчитывается. */
  acceptRev?: number;
  /** Версия записи (время последнего изменения): форма правки шлёт её как `expect` — чужую правку не затереть. */
  updatedAt?: number;
  /** У ведущего сейчас открыта игра этого вечера (ждёт гостей или идёт, действие пульта за 30 минут) — считает сервер. */
  live?: boolean;
  /** Ведущий этого мероприятия отключён владельцем — мероприятие нужно передать другому (12 ноября 2026). */
  hostOff?: boolean;
  /** Стоимость по расчёту, ₽ (решение владельца 12 ноября 2026); null — не указана (мероприятия, записанные раньше). */
  price?: number | null;
  /** Предоплата 2 000 ₽ отмечена (мс): ведущему уходит остаток «к оплате на месте» = стоимость − предоплата. */
  prepaidAt?: number | null;
  /** Кто отметил предоплату — имя. */
  prepaidBy?: string;
  /** «Вернуть предоплату» нажата (мс): клиент отказался не позже чем за 48 часов, мероприятие закрыто. */
  refundAt?: number | null;
  /** Кто запросил возврат — имя. */
  refundBy?: string;
  /** Владелец отметил, что вернул предоплату клиенту (мс). */
  refundDoneAt?: number | null;
  /** Кто ведёт заявку (записал мероприятие или забрал себе): только он правит, отменяет и возвращает предоплату. */
  ownerId?: string;
  ownerName?: string;
  /** «Не смогу провести» (мс): ведущий отказался — нужна замена. Сменили ведущего — снимается. */
  declinedAt?: number | null;
  declinedReason?: string;
  /** После «Проведено»: получил ли ведущий остаток на месте — yes / no / part; пусто — не отмечено. */
  restPaid?: "" | "yes" | "no" | "part";
  /** Сколько получил при «частично», ₽. */
  restAmount?: number | null;
  /** «Созвонились с клиентом» перед мероприятием: когда и кто. */
  calledAt?: number;
  calledBy?: string;
  /** Отзыв после «Проведено»: попросили или получен. */
  review?: "asked" | "got";
  /** Доплата за продление получена, ₽ (0 — продления не было). */
  overtimePaid?: number;
  /** Только в ответе на сохранение: мероприятие записано, а клиент в базу клиентов — нет (добавить вручную). */
  clientNotSaved?: boolean;
  /** Только в ответе на сохранение: клиента не записали, потому что нет полного телефона или ссылки. */
  clientIncomplete?: boolean;
}

/** Клиент агентства (база клиентов владельца; только свой сервер). Данные — только на сервере в России. */
export interface ClientRecord {
  id: string;
  name: string;
  phone: string;
  /** Ссылки на соцсети: https://t.me/…, https://vk.com/…, https://instagram.com/…, https://wa.me/… */
  links: string[];
  status: "new" | "work" | "client" | "held" | "lost";
  /** Кто ведёт клиента: только он меняет карточку, статус и заметку; другие — «Забрать себе». Пусто — никто не взял. */
  /** «Следующий шаг» и его день (YYYY-MM-DD): в этот день — напоминание в колокольчик тому, кто ведёт клиента. */
  nextStep?: string;
  nextAt?: string;
  ownerId?: string;
  ownerName?: string;
  /** Согласие на рассылку: yes — сам отметил или подтвердил; no — отказался. */
  marketing: "yes" | "no" | "unknown";
  marketingAt: number | null;
  /** Откуда согласие: «сайт», «вручную: …». */
  marketingSource: string;
  notes: string;
  createdAt: number;
  lastContactAt: number;
  /** Сколько обращений (заявки, мероприятия). */
  contacts: number;
  /** Откуда последнее обращение: site, question, venue, event, telegram, manual. */
  lastSource: string;
  archived: boolean;
  /** Версия карточки (время последнего изменения): форма шлёт её как `expect`, чтобы не затереть чужую правку. */
  updatedAt: number;
  /** Последняя смена статуса — «В работе · Мария» (кто взял клиента); пусто — статус не меняли. */
  statusLine: string;
  statusAt: number | null;
  /** С какого времени клиент ждёт ответа в Telegram (бот в Telegram для бизнеса); null — не ждёт. */
  tgWaitingSince?: number | null;
  /** Откуда пришёл: site, avito, qr, card, telegram… (`ORIGIN_TITLES`); пусто — не указан. */
  origin?: string;
  /** С какого времени ждёт в «Новом» (таймер идёт); null — не ждёт или карточка заведена до таймера. */
  newSince?: number | null;
  /** Ушёл из «Нового»: когда, сколько ждал и кто взял (таймер стоит). */
  takenAt?: number | null;
  takenMs?: number | null;
  takenBy?: string;
  /** Способ связи: telegram, whatsapp, call (`CLIENT_CONTACT_TITLES`); пусто — не указан. */
  contact?: string;
  /** Рассылка прежним клиентам: когда написали («Получилось отправить? Да»); null — не писали. */
  outreachAt?: number | null;
  /** Куда сообщение не дошло (ошибка Telegram «не найден» и т. п.). */
  outreachFail?: Array<"telegram" | "whatsapp">;
}

/**
 * Отметка рассылки прежнему клиенту: `sent` — написали (`at` — когда) или снять «написали»; `fail` — куда не дошло;
 * `unfail` — снять «не получилось» у способа (сработал) или у всех (`all`, отметили по ошибке).
 */
export interface OutreachMark {
  sent?: boolean;
  at?: number;
  fail?: "telegram" | "whatsapp";
  unfail?: "telegram" | "whatsapp" | "all";
}

/** Один ответ на новую заявку: сколько ждала, кто взял, когда (среднее время ответа). */
export interface ClientResponse {
  userName: string;
  waitedMs: number;
  takenAt: number;
}

export interface ClientContact {
  id: string;
  source: string;
  summary: string;
  at: number;
  /** id заявки по QR или мероприятия — ссылка из истории. */
  ref: string | null;
}

export interface ClientDetails extends ClientRecord {
  history: ClientContact[];
  /** Мероприятия клиента (12 ноября 2026): по записям истории — со статусом для цветного кружка. */
  events?: ClientEventLine[];
}

export type ClientEventLine = Pick<AgencyEvent, "id" | "title" | "day" | "start" | "end" | "hostName" | "cancelled" | "held" | "acceptedAt" | "acceptRev" | "declinedAt">;

/** Строка истории мероприятия: кто и когда что сделал. */
export interface EventLogLine {
  at: number;
  by: string;
  text: string;
}

/**
 * «Активные заказы» (решение владельца 12–13 ноября 2026, логика — docs/active-orders.md): мероприятие с клиентом из
 * истории (`client_contacts`, `source = event`). Нет записи истории — поля клиента пустые.
 */
export interface OrderEvent extends AgencyEvent {
  clientId?: string;
  clientStatus?: ClientRecord["status"];
  /** Кто ведёт клиента (только активный человек). */
  clientOwnerName?: string;
  nextStep?: string;
  nextAt?: string;
  /** У клиента есть другое мероприятие впереди (перенос уже записан). */
  clientAhead?: boolean;
  /** Клиент в архиве. */
  clientArchived?: boolean;
  /** Когда отменили (`cancelled_at`), мс. */
  cancelledAt?: number;
}

/** Клиент в переговорах: «Новый» или «В работе», мероприятия впереди нет. */
export interface OrderTalk {
  id: string;
  name: string;
  phone: string;
  status: "new" | "work";
  ownerName: string;
  nextStep: string;
  nextAt: string;
  /** Анкета «Что хочет клиент» (строки «Дата: …», «Гостей: …», «Программа: …»). */
  notes: string;
  /** Текст последнего обращения с расчётом (≤ 60 дней), пусто — нет. */
  calc: string;
  origin: string;
  newSince: number | null;
  tgWaitingSince: number | null;
  lastContactAt: number;
}

/** Ответ `GET /api/orders`: время сервера и строки страницы. */
export interface OrdersBoard {
  now: number;
  events: OrderEvent[];
  talks: OrderTalk[];
}

/** «Данные по номеру»: всё, что есть в базе по телефону, нику или почте человека (только владелец). */
/** Уведомление колокольчика студии: новое обращение клиента или клиент ждёт ответа в Telegram. */
export interface Notice {
  id: string;
  /** Клиент обращения («new», «waiting», «client» — «клиента забрали»); у мероприятия — пусто. */
  clientId: string;
  /** Мероприятие («event», колокольчик ведущего); у обращений клиентов — нет. */
  eventId?: string;
  kind: "new" | "waiting" | "event" | "client";
  /** «Заявка с сайта», «Из Telegram», «Ждёт ответа в Telegram», «📅 Вам назначено мероприятие». */
  title: string;
  /** Имя клиента (или телефон); у мероприятия — что и когда. */
  name: string;
  /** Первая строка обращения. */
  line: string;
  at: number;
  unread: boolean;
}

export interface NoticesState {
  unread: number;
  items: Notice[];
}

export interface ContactMatches {
  /** Как понят запрос: «+7 915 241-59-99», «@nick», почта. */
  label: string;
  clients: Array<{ id: string; name: string; phone: string; contacts: number; archived: boolean }>;
  /** Заявки на подбор площадки (QR-анкета клиента). */
  requests: Array<{ id: string; number: number; name: string; title: string; archived: boolean }>;
  /** Мероприятия планировщика, где это клиент. */
  events: Array<{ id: string; title: string; day: string; clientName: string; cancelled: boolean }>;
  /** Площадки, где это контактное лицо. */
  venues: Array<{ id: string; name: string; person: string }>;
}

/** Что удалено по запросу человека. */
export interface EraseReport {
  clients: number;
  requests: number;
  events: number;
  venues: number;
}

/** Бот уведомлений глазами владельца: настроен ли, читает ли сообщения, сколько людей подключено. */
export interface TelegramHealth {
  configured: boolean;
  polling: boolean;
  username: string | null;
  lastPollAt: number | null;
  state: "ok" | "conflict" | "error" | "starting" | "off";
  linkedPeople: number;
}

/** Telegram человека команды: подключён ли бот уведомлений. */
export interface TelegramStatus {
  /** Подключение работает на этой версии платформы (бот настроен и слушает сообщения). */
  available: boolean;
  linked: boolean;
  username: string;
}

/** Человек в календаре владельца: имя и профессия, без почты. */
export interface CalendarMember {
  uid: string;
  name: string;
  profession?: string;
  owner: boolean;
}

/** Карточка ведущего в «Команде JoyRest» — без почты, квалификации и баллов. */
export interface TeamMember {
  uid: string;
  name: string;
  bio: string;
  /** Отпечаток аватарки (адрес картинки меняется вместе с ним); null — нет. */
  avatar: string | null;
  cover: string | null;
  /** Владелец агентства. */
  owner: boolean;
  /** С какого дня в JoyRest (дата добавления). */
  since: number | null;
  /** Профессия в команде; нет — ведущий. */
  profession?: string;
}

/** Что экран зала сообщает пульту о себе (не в базе, только в памяти сервера). */
export interface ScreenReport {
  /** Браузер разрешил звук (было касание). */
  soundReady: boolean;
  /** Звук выключен кнопкой на самом экране. */
  muted: boolean;
  /** Музыка не включилась — нужно коснуться экрана. */
  musicBlocked: boolean;
}

export interface ScreenStatus extends ScreenReport {
  /** Когда экран сообщал о себе в последний раз (мс, часы сервера). */
  seenAt: number;
}

// ------------------------------------------------------------------ база площадок (свой сервер)

export type { OfferData, RequestData, RequestStatus, VenueData, VenueFileKind, VenueStatus };

export interface VenueFileInfo {
  sha: string;
  kind: VenueFileKind;
  mime: string;
  size: number;
  name: string;
}

/** Площадка в базе: анкета и наше служебное (статус, оценка, заметки, кто привёл). */
export interface VenueRecord {
  id: string;
  data: VenueData;
  status: VenueStatus;
  rating: number | null;
  notes: string;
  source: "form" | "manual";
  hostId: string | null;
  hostName: string | null;
  files: VenueFileInfo[];
  /** В архиве с этого времени (удалили), null — в базе. */
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** Заявка клиента с номером. */
export interface VenueRequestRecord {
  id: string;
  number: number;
  data: RequestData;
  status: RequestStatus;
  notes: string;
  hostId: string | null;
  hostName: string | null;
  /** Сколько предложений уже отправлено по заявке. */
  offers: number;
  /** В архиве с этого времени, null — в работе. */
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface OfferSummary {
  id: string;
  title: string;
  venues: string[];
  createdAt: number;
}

/** Предложение клиенту, как его видит клиент по ссылке. */
export interface PublicOffer extends OfferData {
  id: string;
  createdAt: number;
}

/** Файл анкеты: фото (сжатое на устройстве) или PDF меню как есть. */
export interface VenueUpload {
  kind: VenueFileKind;
  blob: Blob;
  name: string;
}

/** Игрок не на связи: за него можно войти с другого телефона. */
export interface OfflinePlayer {
  pid: string;
  name: string;
  /** Название команды (режим команд). */
  team: string | null;
}

/** Строка «Игры сейчас» (лёгкая, без снимка игры). */
export interface SessionSummary {
  id: string;
  code: string;
  hostId: string;
  hostName: string;
  gameTitle: string;
  mechanic: string | null;
  phase: SessionPhase;
  screenMode: ScreenMode;
  /** Телефоны гостей. */
  players: number;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  /** «Ждёт гостей» или «идёт», но 12 часов без действий — скорее всего, брошена. */
  stale: boolean;
  /** Идёт или ждёт гостей, а пульт не открыт дольше 30 с (только свой сервер; паспорт общей части, Н-5). */
  pultQuiet?: boolean;
  /** Когда завершили (мс); null — идёт или ждёт гостей. */
  finishedAt?: number | null;
  /** Конец мероприятия этого вечера по планировщику (мс) — для «сверх плана»; null — мероприятия нет. */
  planEnd?: number | null;
  planTitle?: string;
}


/** Сохранённая проверка движений «Танцуй как звезда» (без исходной записи датчиков). */
export interface DanceAttemptSummary {
  id: string;
  sessionId: string;
  tileId: string;
  songKey: string;
  dancer: number;
  pid: string;
  teamId: string | null;
  playerName: string;
  percent: number;
  points: number;
  maxPoints: number;
  createdAt: number;
}
