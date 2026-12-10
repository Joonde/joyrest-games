// Единственная точка входа к данным для экранов, компонентов и механик.
// Наружу — только интерфейсы (contracts.ts) и их экземпляры; Firebase не торчит.
// Реализацию (свой сервер или Firebase) выбирает active.ts по метке сервера.
export * from "./types";
export type * from "./contracts";
export * as permissions from "./permissions";
export type { Actor } from "./permissions";

export {
  activityRepo,
  answersRepo,
  audienceRepo,
  authService,
  calendarRepo,
  clientsRepo,
  noticesRepo,
  telegramRepo,
  clock,
  eventsRepo,
  financeRepo,
  gamesRepo,
  hardwareRepo,
  teamLobbyRepo,
  teamSuggestionsRepo,
  teamLobbyAvailable,
  mediaRepo,
  participantsRepo,
  proposalsRepo,
  staffRepo,
  tracksRepo,
  videosRepo,
  finaleRepo,
  photosRepo,
  brandingsRepo,
  decksRepo,
  drawingsRepo,
  pollsRepo,
  gameFoldersRepo,
  teamRepo,
  screenRepo,
  resultsRepo,
  roomsRepo,
  roomsAvailable,
  sessionsRepo,
  usersRepo,
  venuesRepo,
} from "./active";

export { answerId } from "./answers";
export { CLIP_FADES, DEFAULT_TRACK_CLIP, isClipped, parseTrackClip } from "./trackClip";
export { dataBackend } from "./backend";
export { edition, type Edition } from "./edition";
export { CUE_SOUNDS, DEFAULT_MIX, SCREEN_REPORT_MS, SCREEN_STALE_MS, SLIDE_LIMITS } from "./cues";
export {
  useAuth,
  useGuestSignIn,
  useLoad,
  useSessionByCode,
  type AuthState,
  type GuestSignInState,
  type LoadState,
  type SessionByCodeOptions,
  type SessionLoadState,
} from "./hooks";
export { preloadData } from "./firebase";
export { connection } from "./connection";
export * from "./localHardware";
export { Cancelled, errorCodeOf, isPermanentError, retryBriefly, retryDelay, withRetry } from "./retry";
