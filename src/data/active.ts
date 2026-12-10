/**
 * Выбор реализации слоя данных по метке сервера (backend.ts): свой сервер или Firebase.
 * index.ts и hooks.ts берут экземпляры только отсюда. Firebase SDK грузится лениво, поэтому
 * на своём сервере он не скачивается, хотя модули Firebase-реализации подключены.
 */
import type {
  ActivityRepository,
  AnswersRepository,
  AuthService,
  ClockService,
  GamesRepository,
  MediaRepository,
  ParticipantsRepository,
  ProposalsRepository,
  ScreenStatusRepository,
  AudienceRepository,
  CalendarRepository,
  EventsRepository,
  ClientsRepository,
  NoticesRepository,
  TelegramRepository,
  TeamRepository,
  TracksRepository,
  VideosRepository,
  FinaleRepository,
  EventPhotosRepository,
  BrandingsRepository,
  DecksRepository,
  DrawingsRepository,
  PollsRepository,
  StaffRepository,
  ResultsRepository,
  RoomsRepository,
  SessionsRepository,
  UsersRepository,
  VenuesRepository,
  HardwareRepository,
  TeamLobbyRepository,
  TeamSuggestionsRepository,
} from "./contracts";
import { answersRepository } from "./answers";
import { authService as firebaseAuthService } from "./auth";
import { dataBackend } from "./backend";
import { edition } from "./edition";
import { clockService as firestoreClock } from "./clock";
import { gamesRepository } from "./games";
import { mediaRepository } from "./media";
import { participantsRepository } from "./participants";
import { resultsRepository } from "./results";
import { firebaseRoomsRepository } from "./rooms";
import { serverAuthService } from "./server/auth";
import { serverActivityRepository } from "./server/activity";
import { serverCalendarRepository } from "./server/calendar";
import { serverEventsRepository } from "./server/events";
import { serverClientsRepository } from "./server/clients";
import { serverNoticesRepository } from "./server/notices";
import { serverTelegramRepository } from "./server/telegram";
import { serverGameFolders, serverGamesRepository } from "./server/games";
import { serverMediaRepository } from "./server/media";
import { serverAnswersRepository } from "./server/answers";
import { serverHardwareRepository } from "./server/hardware";
import { serverTeamLobbyRepository } from "./server/teamLobby";
import { serverTeamSuggestionsRepository } from "./server/teamSuggestions";
import { serverClock } from "./server/clock";
import { serverParticipantsRepository } from "./server/participants";
import { serverProposalsRepository } from "./server/proposals";
import { serverStaffRepository } from "./server/staff";
import { serverFinanceRepository } from "./server/finance";
import { serverScreenStatusRepository } from "./server/screen";
import { serverAudienceRepository } from "./server/audience";
import { serverTeamRepository } from "./server/team";
import { serverTracksRepository } from "./server/tracks";
import { serverVideosRepository } from "./server/videos";
import { serverFinaleRepository } from "./server/finale";
import { serverEventPhotosRepository } from "./server/photos";
import { serverBrandingsRepository } from "./server/brandings";
import { serverDecksRepository } from "./server/decks";
import { serverDrawingsRepository } from "./server/drawings";
import { serverPollsRepository } from "./server/polls";
import { serverResultsRepository } from "./server/results";
import { serverRoomsRepository } from "./server/rooms";
import { serverSessionsRepository } from "./server/sessions";
import { serverUsersRepository } from "./server/users";
import { serverVenuesRepository } from "./server/venues";
import { sessionsRepository } from "./sessions";
import { usersRepository } from "./users";

const server = dataBackend() === "server";
/**
 * Разделы агентства (CRM, команда, баллы, площадки, Telegram, предложения в библиотеку) — только на
 * своём сервере в платформе агентства. В Лайте их хранилища null: экраны и меню прячут их так же,
 * как в Firebase-версии, а сервер Лайта их адресов не регистрирует (server/src/app.ts).
 */
const agency = server && edition() !== "lite";

export const authService: AuthService = server ? serverAuthService : firebaseAuthService;
export const usersRepo: UsersRepository = server ? serverUsersRepository : usersRepository;
export const gamesRepo: GamesRepository = server ? serverGamesRepository : gamesRepository;
export const mediaRepo: MediaRepository = server ? serverMediaRepository : mediaRepository;
export const sessionsRepo: SessionsRepository = server ? serverSessionsRepository : sessionsRepository;
export const participantsRepo: ParticipantsRepository = server ? serverParticipantsRepository : participantsRepository;
export const answersRepo: AnswersRepository = server ? serverAnswersRepository : answersRepository;
/** Физические кнопки доступны только на своём сервере; Firebase скрывает настройку. */
export const hardwareRepo: HardwareRepository | null = server ? serverHardwareRepository : null;
/** Управляемое командное лобби — только свой сервер; у Firebase — только прежнее лобби. */
export const teamSuggestionsRepo: TeamSuggestionsRepository | null = server ? serverTeamSuggestionsRepository : null;
export const teamLobbyRepo: TeamLobbyRepository | null = server ? serverTeamLobbyRepository : null;
/** Сервер разрешил создание новых сессий с управляемым лобби. */
export const teamLobbyAvailable = server && typeof document !== "undefined" &&
  document.querySelector('meta[name="joyrest-team-lobby"]')?.getAttribute("content") === "on";
export const resultsRepo: ResultsRepository = server ? serverResultsRepository : resultsRepository;
export const clock: ClockService = server ? serverClock : firestoreClock;
/** Быстрый канал (игровые комнаты) — только свой сервер; у Firebase — `unimplemented`. */
export const roomsRepo: RoomsRepository = server ? serverRoomsRepository : firebaseRoomsRepository;
/** Игровые комнаты есть (свой сервер): без них игры в комнате («Бубликатор») не предлагаются. */
export const roomsAvailable: boolean = server;

/** Предложения в библиотеку — только на своём сервере. */
export const proposalsRepo: ProposalsRepository | null = agency ? serverProposalsRepository : null;

/** Квалификация, стаж и баллы ведущих — только на своём сервере. */
export const staffRepo: StaffRepository | null = agency ? serverStaffRepository : null;
export const financeRepo = agency ? serverFinanceRepository : null;
/** Папки «Моих игр» — только свой сервер. */
export const gameFoldersRepo: typeof serverGameFolders | null = server ? serverGameFolders : null;
/** Музыка — только свой сервер. */
export const tracksRepo: TracksRepository | null = server ? serverTracksRepository : null;
/** Фотоотчёт мероприятия — только свой сервер. */
export const photosRepo: EventPhotosRepository | null = agency ? serverEventPhotosRepository : null;
export const brandingsRepo: BrandingsRepository | null = agency ? serverBrandingsRepository : null;
export const decksRepo: DecksRepository | null = server ? serverDecksRepository : null;
/** Рисунки гостей «Аквариума и Ёлки» — только свой сервер. */
export const drawingsRepo: DrawingsRepository | null = server ? serverDrawingsRepository : null;
/** «Опрос гостей заранее» для «Что скажет большинство» — только свой сервер. */
export const pollsRepo: PollsRepository | null = server ? serverPollsRepository : null;
/** Конец игры: чаевые и отзывы — только свой сервер. */
export const finaleRepo: FinaleRepository | null = agency ? serverFinaleRepository : null;
/** Видео JoyRest — только свой сервер. */
export const videosRepo: VideosRepository | null = server ? serverVideosRepository : null;
/** «Команда JoyRest» — только свой сервер. */
export const teamRepo: TeamRepository | null = agency ? serverTeamRepository : null;
/** Экран зала сообщает пульту, что он на связи и звук разрешён, — только свой сервер. */
export const screenRepo: ScreenStatusRepository | null = server ? serverScreenStatusRepository : null;
/** «Помощь зала» по QR — только свой сервер. */
export const audienceRepo: AudienceRepository | null = server ? serverAudienceRepository : null;
/** База площадок, анкеты и предложения клиентам — только свой сервер. */
export const venuesRepo: VenuesRepository | null = agency ? serverVenuesRepository : null;
/** Календарь команды — только свой сервер. */
export const calendarRepo: CalendarRepository | null = agency ? serverCalendarRepository : null;
/** Планировщик мероприятий — только свой сервер. */
export const eventsRepo: EventsRepository | null = agency ? serverEventsRepository : null;
/** База клиентов — только свой сервер. */
export const clientsRepo: ClientsRepository | null = agency ? serverClientsRepository : null;
export const noticesRepo: NoticesRepository | null = agency ? serverNoticesRepository : null;
export const activityRepo: ActivityRepository | null = agency ? serverActivityRepository : null;
/** Свой Telegram для уведомлений — только свой сервер. */
export const telegramRepo: TelegramRepository | null = agency ? serverTelegramRepository : null;
