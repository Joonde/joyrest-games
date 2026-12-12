/**
 * Игра в реальном времени на своём сервере (PR 4.1, CLAUDE.md, «Платформа на своём сервере»):
 * сессии, участники, ответы, итоги, часы и потоки изменений.
 *
 * Изменения — обычные запросы (REST), подписки — поток событий сервера (Server-Sent Events,
 * `GET /api/stream/...`): снимок при подписке, дальше только изменения. Браузер сам
 * переподключается к потоку; если поток не работает — опрос раз в 2 секунды.
 * Права — функции src/data/permissions.ts; время старта шага и ответа ставит сервер,
 * `canSubmitAnswer` проверяется по его часам. Все записи повторяемы: id создаёт браузер,
 * ответ — ключ (сессия, шаг, участник).
 */
import { accepts as acceptsFreeze } from "../../src/mechanics/freeze/logic";
import { accepts as acceptsMemory } from "../../src/mechanics/memory/logic";
import { parseBranding } from "../../src/core/branding";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Sql, TransactionSql } from "postgres";
import { generateSessionCode } from "../../src/core/code";
import { cleanName, NAME_MAX_LENGTH } from "../../src/core/names";
import { adjustBoard, MAX_SCORE_DELTA, meetsExpect, restoreRouletteClock } from "../../src/core/session";
import { compactBoard } from "../../src/core/results";
import { breakStats, parseBreaks, trackBreaks } from "../../src/core/eventTime";
import { retentionCutoff } from "../../src/core/retention";
import { EVENING_MECHANIC, moveProgram, newProgram, NOT_IN_EVENING, parseProgram, PROGRAM_LIMITS, publicProgram, storedSnapshots, type ProgramAction, type StoredProgram } from "../../src/core/program";
import { parseCue, parseMix, parseMusic, parsePeek, parseScreenReport, parseSlide, parseTeams, SCREEN_STALE_MS } from "../../src/data/cues";
import * as permissions from "../../src/data/permissions";
import type { ChangeExpect, Leaderboard, LeaderboardEntry, LeaderboardPatch, ScreenStatus, SessionPhase, SessionState, StepStage } from "../../src/data/types";
import { awardGamePoints } from "./staff";
import { WindowLimiter } from "./lead";
import { randomBytes } from "node:crypto";
import { isOnline } from "../../src/core/presence";
import { actorOf, apiGuard, deviceCookie, identityOf, tokenHash, type Identity } from "./auth";
import { canHardwareBuzz, canTeamMemberBuzz, type HardwareSource } from "../../src/core/hardware";
import { snapshotContent } from "../../src/core/games";
import { parseLotto } from "../../src/mechanics/lotto/content";
import { cancelStoredEffects, riskOf, spinThemeOf, themeOptions } from "../../src/mechanics/roulette/bonuses";
import { parseRoulette } from "../../src/mechanics/roulette/content";
import { parseRouletteResult, parseThemesAnswer } from "../../src/mechanics/roulette/logic";
import { acceptsTaskAnswer, activeTeams } from "../../src/mechanics/roulette/tasks";
import { currentTask } from "../../src/mechanics/roulette/turn";
import { validMemberClaim } from "../../src/mechanics/lotto/logic";
import { aggregateSuggestions, suggestionRule, suggestionValue } from "../../src/core/teamSuggestions";
import { survivalEventFor, survivalSessionFor } from "./survivalPrivacy";
import { PARTICIPANT_COLUMNS, participantOf, type ParticipantRow } from "./participantRows";
import { createTeamLobby, NO_TEAM_LOBBY } from "./teamLobby";
import { newFormation, parseTeamFormation, publicFormation } from "../../src/core/teamFormation";

export interface LiveOptions {
  sql: Sql;
  isSite?: (request: FastifyRequest) => boolean;
  /** Часы сервера (подменяются в тестах). */
  now?: () => number;
  /** Пауза между «я жив» в потоке, мс. */
  keepAliveMs?: number;
  /** Управляемое командное лобби (`teamLobbyEnabled`); выключено — сессии только с прежним лобби. По умолчанию да (тесты). */
  teamLobby?: boolean;
  /**
   * Оформление под заказчика в сессиях (по умолчанию да). В Лайте нет: это платный «Фирменный шаблон», в тариф не
   * входит — сервер такое оформление не сохраняет, что бы ни прислал браузер.
   */
  brandings?: boolean;
}

// ------------------------------------------------------------------ рассылка

type Listener = (event: object) => void;

/** Событие сериализуется один раз на всех подписчиков (500 гостей — одна строка, а не 500). */
const frames = new WeakMap<object, string>();
export function sseFrame(event: object): string {
  let frame = frames.get(event);
  if (frame === undefined) {
    frame = `data: ${JSON.stringify(event)}\n\n`;
    frames.set(event, frame);
  }
  return frame;
}

/** Медленный телефон, у которого накопилось больше этого, отключается — переподключится со свежим снимком. */
export const STREAM_BACKLOG_BYTES = 512 * 1024;

/**
 * Открытые потоки событий для остановки приложения: `closeAll` сначала вызывает закрытие потока (отписка от Hub и
 * «я жив»), потом заканчивает ответ; после начала остановки `admit()` — false (новый поток получает 503).
 */
export class OpenStreams<R extends { destroyed: boolean; writableEnded: boolean; end(): unknown }> {
  private readonly open = new Map<R, () => void>();
  private closing = false;

  admit(): boolean {
    return !this.closing;
  }

  add(res: R, close: () => void): void {
    this.open.set(res, close);
  }

  delete(res: R): void {
    this.open.delete(res);
  }

  get size(): number {
    return this.open.size;
  }

  closeAll(): void {
    this.closing = true;
    for (const [res, close] of [...this.open]) {
      close();
      if (!res.destroyed && !res.writableEnded) res.end();
    }
    this.open.clear();
  }
}

/** Канал Hub для всех комнат: за игрока вошёл другой телефон (`{ type: "moved", pid }`). */
export const DEVICES_CHANNEL = "devices";

/** Подписчики по каналам: session:<id>, participants:<id>, answers:<id>. Один процесс app. */
export class Hub {
  private readonly channels = new Map<string, Set<Listener>>();
  private readonly flushers = new Set<(sessionId: string) => Promise<void>>();

  subscribe(channel: string, listener: Listener): () => void {
    let set = this.channels.get(channel);
    if (!set) {
      set = new Set();
      this.channels.set(channel, set);
    }
    set.add(listener);
    const own = set;
    let done = false;
    // Повторная отписка ничего не делает: иначе она стёрла бы канал, в котором уже новые подписчики.
    return () => {
      if (done) return;
      done = true;
      own.delete(listener);
      if (own.size === 0 && this.channels.get(channel) === own) this.channels.delete(channel);
    };
  }

  publish(channel: string, event: object): void {
    for (const listener of this.channels.get(channel) ?? []) listener(event);
  }

  count(channel: string): number {
    return this.channels.get(channel)?.size ?? 0;
  }

  /**
   * Перед итогами игры («Завершить игру»): дописать в базу то, что ещё в памяти (игровые комнаты — отметки «играл в раунде»,
   * `room_play`). Иначе баллы ведущему считались бы без последних отметок (проверка 2d, №3).
   */
  onFlush(flusher: (sessionId: string) => Promise<void>): () => void {
    this.flushers.add(flusher);
    return () => this.flushers.delete(flusher);
  }

  async flush(sessionId: string): Promise<void> {
    await Promise.all([...this.flushers].map((f) => f(sessionId).catch(() => undefined)));
  }
}

// ------------------------------------------------------------------ данные

interface SessionRow {
  id: string;
  code: string;
  host_id: string;
  game_id: string | null;
  game_title: string;
  mechanic: string | null;
  game_snapshot: unknown;
  theme_id: string;
  play_mode: string;
  screen_mode: string;
  state: unknown;
  leaderboard: unknown;
  version: number;
  created_at: Date | null;
  /** «Начать игру» (миграция 0005). */
  started_at?: Date | null;
  /** Начало вечера: первый гость (миграция 0014). */
  event_started_at?: Date | null;
  /** Перерывы (`src/core/eventTime.ts`). */
  breaks?: unknown;
  /** Мероприятие из блоков (миграция 0016, `src/core/program.ts`). */
  program?: unknown;
  /** Оформление под заказчика (миграция 0027, `src/core/branding.ts`). */
  branding?: unknown;
  /** Управляемое командное лобби (миграция 0050, `src/core/teamFormation.ts`); null — прежнее лобби. */
  team_formation?: unknown;
}

const SESSION_COLUMNS = ["id", "code", "host_id", "game_id", "game_title", "mechanic", "game_snapshot", "theme_id", "play_mode", "screen_mode", "state", "leaderboard", "created_at", "started_at", "event_started_at", "breaks", "program", "branding", "team_formation"];
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CODE = /^\d{6}$/;
const PHASES = new Set<SessionPhase>(["lobby", "playing", "finished"]);
const STAGES = new Set<StepStage>(["ready", "question", "reveal", "board", "podium"]);
const SMALL_BODY = 16 * 1024;
/** Сигнал «я на связи» уходит пульту не чаще раза в столько (телефон шлёт раз в 30 с). */
const TOUCH_PUBLISH_MS = 55_000;
/** Когда последний сигнал участника ушёл пульту (`session:pid`). */
const touchPublished = new Map<string, number>();
/** Команд в одной сессии. */
const MAX_TEAMS = 100;
/** «Помощь зала» по QR: сколько сессий и голосов на шаг помним (только память процесса). */
const AUDIENCE_SESSIONS_MAX = 2000;
const AUDIENCE_VOTES_MAX = 3000;
/** Сколько сессий с экраном зала помним (старые вытесняются). */
const SCREENS_MAX = 5000;
/** Пульт молчит дольше — «Пульт не открыт» (паспорт общей части, Н-5). */
const PULT_QUIET_MS = 30_000;
/** Экран зала — только если пульт молчит дольше минуты и гости ждут внесения в таблицу. */
const PULT_QUIET_HALL_MS = 60_000;
/** Мероприятие из блоков: до пяти снимков игр в одном запросе (Caddy пускает тела до 2 МБ). */
const PROGRAM_BODY = 1900 * 1024;
/** Сколько старых сессий удаляется за один вход admin; остальные — в следующий раз. */
export const CLEANUP_LIMIT = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Ответ на текущем шаге можно поменять: так отмечает ведущий (`state.result.changeable`). */
export function answersChangeable(state: unknown): boolean {
  if (!isRecord(state)) return false;
  const result = state.result;
  return isRecord(result) && result.changeable === true;
}

export function normalizeState(value: unknown): SessionState {
  const s = isRecord(value) ? value : {};
  const revealed = s.revealed === true;
  return {
    phase: PHASES.has(s.phase as SessionPhase) ? (s.phase as SessionPhase) : "lobby",
    step: num(s.step),
    startedAt: typeof s.startedAt === "number" ? s.startedAt : null,
    revealed,
    stage: STAGES.has(s.stage as StepStage) ? (s.stage as StepStage) : revealed ? "reveal" : "ready",
    timeLimit: typeof s.timeLimit === "number" ? s.timeLimit : null,
    answered: num(s.answered),
    result: s.result ?? null,
    cue: parseCue(s.cue),
    music: parseMusic(s.music),
    mix: parseMix(s.mix),
    slide: parseSlide(s.slide),
    teams: parseTeams(s.teams),
    peek: parsePeek(s.peek),
  };
}

export function parseEntry(value: unknown): LeaderboardEntry | null {
  if (!isRecord(value) || typeof value.name !== "string" || value.name.length > 120) return null;
  const entry: LeaderboardEntry = { name: value.name, kind: value.kind === "team" ? "team" : "player", score: num(value.score) };
  if (typeof value.colorIndex === "number") entry.colorIndex = value.colorIndex;
  if (typeof value.last === "number") entry.last = value.last;
  if (typeof value.captainUid === "string" && ID.test(value.captainUid)) entry.captainUid = value.captainUid;
  // Раунды и стрелки (CLAUDE.md, раздел 6, «Раунды и табло»).
  if (typeof value.roundBase === "number" && Number.isFinite(value.roundBase)) entry.roundBase = value.roundBase;
  if (typeof value.move === "number" && Number.isInteger(value.move)) entry.move = value.move;
  if (typeof value.race === "number" && Number.isInteger(value.race) && value.race >= 0 && value.race <= 1000) entry.race = value.race;
  if (typeof value.group === "string" && ID.test(value.group)) entry.group = value.group;
  return entry;
}

function normalizeBoard(value: unknown): Leaderboard {
  const board: Leaderboard = {};
  if (!isRecord(value)) return board;
  for (const [id, raw] of Object.entries(value)) {
    const entry = parseEntry(raw);
    if (entry) board[id] = entry;
  }
  return board;
}

function blockGameId(row: SessionRow): string | null {
  const program = parseProgram(row.program ?? null);
  return program?.at === "block" ? (program.blocks[program.index]?.gameId ?? null) : null;
}

function teamFormationOf(row: SessionRow) {
  if (row.play_mode !== "teams") return null;
  const formation = parseTeamFormation(row.team_formation ?? null);
  return formation ? publicFormation(formation) : null;
}

interface SessionViewer {
  uid: string | null;
  full: boolean;
}

function sessionOf(row: SessionRow, viewer: SessionViewer = { uid: null, full: false }) {
  const session = {
    id: row.id,
    code: row.code,
    hostId: row.host_id,
    // Вечер из блоков: картинки блока лежат у его игры — браузеру id игры текущего блока.
    gameId: blockGameId(row) ?? row.game_id,
    gameTitle: row.game_title,
    mechanic: row.mechanic,
    gameSnapshot: row.game_snapshot ?? null,
    themeId: row.theme_id,
    playMode: (row.play_mode === "teams" ? "teams" : "solo") as "teams" | "solo",
    screenMode: (row.screen_mode === "remote" || row.screen_mode === "none" ? row.screen_mode : "laptop") as "remote" | "none" | "laptop",
    state: normalizeState(row.state),
    leaderboard: normalizeBoard(row.leaderboard),
    createdAt: row.created_at ? row.created_at.getTime() : null,
    eventStartedAt: row.event_started_at ? row.event_started_at.getTime() : null,
    breaks: parseBreaks(row.breaks),
    // Программа вечера без снимков игр (их знает только сервер).
    program: publicProgram(row.program ?? null),
    branding: parseBranding(row.branding ?? null),
    // Без списка исключённых: снимок сессии уходит всем, исключения видит только пульт (поток лобби).
    teamFormation: teamFormationOf(row),
    version: row.version,
  };
  return survivalSessionFor(session, viewer.uid, viewer.full);
}

/** Изменение пульта: какие поля состояния и записи таблицы меняются. */
export interface CheckedChange {
  state: Partial<Omit<SessionState, "startedAt">> & { startedAt?: "server" | null };
  leaderboard: Record<string, LeaderboardEntry | null>;
  expect?: ChangeExpect;
  addScore?: Record<string, number>;
  rename?: Record<string, string>;
  patch?: Record<string, LeaderboardPatch>;
}

/** После «Завершить игру» пульт управляет только музыкой, звуками и слайдами. */
const AFTER_FINISH = new Set(["cue", "music", "mix", "slide", "peek"]);

export function allowedAfterFinish(change: CheckedChange): boolean {
  return (
    Object.keys(change.state).every((key) => AFTER_FINISH.has(key)) &&
    Object.keys(change.leaderboard).length === 0 &&
    Object.keys(change.addScore ?? {}).length === 0 &&
    Object.keys(change.rename ?? {}).length === 0 &&
    Object.keys(change.patch ?? {}).length === 0
  );
}

/** Проверяет изменение пульта; неверное — null. Лишние поля состояния отбрасываются. */
export function checkChange(value: unknown): CheckedChange | null {
  if (!isRecord(value)) return null;
  const state: CheckedChange["state"] = {};
  const raw = value.state === undefined ? {} : value.state;
  if (!isRecord(raw)) return null;
  if (raw.phase !== undefined) {
    if (!PHASES.has(raw.phase as SessionPhase)) return null;
    state.phase = raw.phase as SessionPhase;
  }
  if (raw.step !== undefined) {
    if (!Number.isInteger(raw.step) || (raw.step as number) < 0) return null;
    state.step = raw.step as number;
  }
  if (raw.startedAt !== undefined) {
    if (raw.startedAt !== "server" && raw.startedAt !== null) return null;
    state.startedAt = raw.startedAt;
  }
  if (raw.revealed !== undefined) state.revealed = raw.revealed === true;
  if (raw.stage !== undefined) {
    if (!STAGES.has(raw.stage as StepStage)) return null;
    state.stage = raw.stage as StepStage;
  }
  if (raw.timeLimit !== undefined) {
    if (raw.timeLimit !== null && typeof raw.timeLimit !== "number") return null;
    state.timeLimit = raw.timeLimit as number | null;
  }
  if (raw.answered !== undefined) state.answered = num(raw.answered);
  if ("result" in raw) state.result = raw.result ?? null;
  if ("cue" in raw) {
    if (raw.cue !== null && parseCue(raw.cue) === null) return null;
    state.cue = parseCue(raw.cue);
  }
  if ("music" in raw) {
    if (raw.music !== null && parseMusic(raw.music) === null) return null;
    state.music = parseMusic(raw.music);
  }
  if ("mix" in raw) {
    if (raw.mix !== null && parseMix(raw.mix) === null) return null;
    state.mix = parseMix(raw.mix);
  }
  if ("slide" in raw) {
    if (raw.slide !== null && parseSlide(raw.slide) === null) return null;
    state.slide = parseSlide(raw.slide);
  }
  if ("teams" in raw) {
    if (raw.teams !== null && parseTeams(raw.teams) === null) return null;
    state.teams = parseTeams(raw.teams);
  }
  if ("peek" in raw) {
    if (raw.peek !== null && parsePeek(raw.peek) === null) return null;
    state.peek = parsePeek(raw.peek);
  } else if (raw.step !== undefined || raw.stage !== undefined || raw.phase !== undefined) {
    // Игра пошла дальше (вопрос, ответ, награждение) — таблица «посмотреть сейчас» уходит с экрана.
    state.peek = null;
  }

  const leaderboard: CheckedChange["leaderboard"] = {};
  const board = value.leaderboard === undefined ? {} : value.leaderboard;
  if (!isRecord(board)) return null;
  for (const [pid, entry] of Object.entries(board)) {
    if (!ID.test(pid)) return null;
    if (entry === null) leaderboard[pid] = null;
    else {
      const parsed = parseEntry(entry);
      if (!parsed) return null;
      leaderboard[pid] = parsed;
    }
  }

  const checked: CheckedChange = { state, leaderboard };
  if (value.expect !== undefined) {
    if (!isRecord(value.expect)) return null;
    const { phase, step, stage, result, slide, answers, timeLimit } = value.expect;
    const expect: ChangeExpect = {};
    if (timeLimit !== undefined) {
      if (timeLimit !== null && (typeof timeLimit !== "number" || !Number.isFinite(timeLimit))) return null;
      expect.timeLimit = timeLimit;
    }
    if (answers !== undefined) {
      // Отметка списка ответов, по которому пульт считал очки (`answersMark`): проверяется под блокировкой строки.
      if (!isRecord(answers)) return null;
      const { step: at, count, last, sum } = answers;
      if (!Number.isInteger(at) || (at as number) < 0 || !Number.isInteger(count) || (count as number) < 0) return null;
      if (last !== null && (typeof last !== "number" || !Number.isFinite(last))) return null;
      if (!Number.isSafeInteger(sum) || (sum as number) < 0) return null;
      expect.answers = { step: at as number, count: count as number, last: last as number | null, sum: sum as number };
    }
    if (slide !== undefined) {
      // id слайда на экране (или null — слайда нет): конец перерыва с двух пультов не уберёт чужой слайд.
      if (slide === null) expect.slide = null;
      else if (typeof slide === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(slide)) expect.slide = slide;
      else return null;
    }
    if (result !== undefined) {
      if (typeof result !== "string" || result.length > 40) return null;
      expect.result = result;
    }
    if (phase !== undefined) {
      if (!PHASES.has(phase as SessionPhase)) return null;
      expect.phase = phase as SessionPhase;
    }
    if (step !== undefined) {
      if (!Number.isInteger(step) || (step as number) < 0) return null;
      expect.step = step as number;
    }
    if (stage !== undefined) {
      if (!STAGES.has(stage as StepStage)) return null;
      expect.stage = stage as StepStage;
    }
    checked.expect = expect;
  }
  if (value.addScore !== undefined) {
    if (!isRecord(value.addScore)) return null;
    const addScore: Record<string, number> = {};
    for (const [pid, delta] of Object.entries(value.addScore)) {
      if (!ID.test(pid) || typeof delta !== "number" || !Number.isFinite(delta) || Math.abs(delta) > MAX_SCORE_DELTA) return null;
      addScore[pid] = delta;
    }
    checked.addScore = addScore;
  }
  if (value.rename !== undefined) {
    if (!isRecord(value.rename)) return null;
    const rename: Record<string, string> = {};
    for (const [pid, name] of Object.entries(value.rename)) {
      const clean = typeof name === "string" ? cleanName(name).slice(0, NAME_MAX_LENGTH) : "";
      if (!ID.test(pid) || !clean) return null;
      rename[pid] = clean;
    }
    checked.rename = rename;
  }
  if (value.patch !== undefined) {
    // Поля записи без очков (паспорт квиза, К-Н-3): только известные, числа — как в `parseEntry`.
    if (!isRecord(value.patch)) return null;
    const patch: Record<string, LeaderboardPatch> = {};
    for (const [pid, raw] of Object.entries(value.patch)) {
      if (!ID.test(pid) || !isRecord(raw)) return null;
      const fields: LeaderboardPatch = {};
      for (const [key, v] of Object.entries(raw)) {
        if (typeof v !== "number" || !Number.isFinite(v)) return null;
        if (key === "last" || key === "roundBase") fields[key] = v;
        else if (key === "move" && Number.isInteger(v)) fields.move = v;
        else if (key === "race" && Number.isInteger(v) && v >= 0 && v <= 1000) fields.race = v;
        else return null;
      }
      patch[pid] = fields;
    }
    checked.patch = patch;
  }
  return checked;
}

/** Новое состояние и таблица после изменения; время старта шага — по часам сервера. */
export function applyChange(state: SessionState, board: Leaderboard, change: CheckedChange, now: number, mechanic: string | null = null): { state: SessionState; leaderboard: Leaderboard } {
  const { startedAt, ...rest } = change.state;
  const next: SessionState = { ...state, ...rest };
  if (startedAt !== undefined) next.startedAt = startedAt === "server" ? now : null;
  restoreRouletteClock(mechanic, state, next);
  const leaderboard: Leaderboard = { ...board };
  for (const [pid, entry] of Object.entries(change.leaderboard)) {
    if (entry === null) delete leaderboard[pid];
    else leaderboard[pid] = entry;
  }
  if (mechanic === "roulette") {
    const cancelled = cancelStoredEffects(next.result, (team) => next.phase === "finished" || leaderboard[team]?.kind !== "team");
    if (cancelled) next.result = cancelled;
  }
  return { state: next, leaderboard: adjustBoard(leaderboard, change.addScore, change.rename, change.patch) };
}

/** Начало игры: шаг 0, как у Firebase-версии (sessions.setPhase). */
export const PLAYING_RESET: CheckedChange["state"] = {
  phase: "playing",
  step: 0,
  startedAt: null,
  revealed: false,
  stage: "ready",
  timeLimit: null,
  answered: 0,
  result: null,
};


interface AnswerRow {
  step: number;
  pid: string;
  uid: string;
  value: unknown;
  submitted_at: Date | null;
  /** Телефон по умолчанию; физический источник появляется из миграции 0049. */
  source?: "phone" | HardwareSource;
  buzz_author?: string | null;
}

function answerOf(row: AnswerRow) {
  return {
    id: `${row.step}_${row.pid}`,
    step: row.step,
    pid: row.pid,
    uid: row.uid,
    value: row.value ?? null,
    submittedAt: row.submitted_at ? row.submitted_at.getTime() : null,
    source: row.source ?? "phone",
    ...(row.buzz_author ? { buzzAuthor: row.buzz_author } : {}),
  };
}

interface HardwareBindingRow {
  id: string;
  session_id: string;
  participant_id: string;
  source: HardwareSource;
  hardware_id: string;
  alias: string;
}

const HARDWARE_COLUMNS = ["id", "session_id", "participant_id", "source", "hardware_id", "alias"];

function hardwareBindingOf(row: HardwareBindingRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    participantId: row.participant_id,
    source: row.source,
    hardwareId: row.hardware_id,
    alias: row.alias,
  };
}

interface ResultRow {
  id: string;
  host_id: string;
  code: string;
  game_title: string;
  mechanic: string | null;
  theme_id: string;
  play_mode: string;
  played_at: Date | null;
  participants_count: number;
  board: unknown;
  started_at?: Date | null;
  finished_at?: Date | null;
  breaks_ms?: string | number | null;
  breaks_count?: number | null;
}

function resultOf(row: ResultRow) {
  return {
    id: row.id,
    hostId: row.host_id,
    code: row.code,
    gameTitle: row.game_title,
    mechanic: row.mechanic,
    themeId: row.theme_id,
    playMode: row.play_mode === "teams" ? "teams" : "solo",
    playedAt: row.played_at ? row.played_at.getTime() : null,
    participantsCount: row.participants_count,
    board: Array.isArray(row.board) ? row.board : [],
    startedAt: row.started_at ? row.started_at.getTime() : null,
    finishedAt: row.finished_at ? row.finished_at.getTime() : null,
    breaksMs: Number(row.breaks_ms ?? 0) || 0,
    breaksCount: row.breaks_count ?? 0,
  };
}

/** Имя игрока или команды: как validName в firestore.rules — непустое, не длиннее NAME_MAX_LENGTH. */
function validName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= NAME_MAX_LENGTH;
}

/** Итоги сессии для истории — по таблице лидеров на сервере. `replace` — завершение (обновить). */
/**
 * Уборка: сессии старше `cutoff` — с участниками и ответами (итоги сначала сохраняются в историю). Вызывают
 * владелец при входе в «Управление» и ночная уборка сервера (`cleanup.ts`), по 100 за раз.
 */
export async function expireSessions(sql: Sql, cutoff: Date, limit = CLEANUP_LIMIT): Promise<{ deleted: number; more: boolean }> {
  const rows = await sql<SessionRow[]>`
    select ${sql(SESSION_COLUMNS)}, version::int as version from sessions
    where created_at < ${cutoff} order by created_at limit ${limit + 1}`;
  const batch = rows.slice(0, limit);
  for (const row of batch) {
    await sql.begin(async (tx) => {
      if (Object.keys(normalizeBoard(row.leaderboard)).length > 0) {
        const [{ count }] = await tx<{ count: number }[]>`
          select count(*)::int as count from participants where session_id = ${row.id} and kind = 'player'`;
        await saveResult(tx, row, count, false);
      }
      await tx`delete from answers where session_id = ${row.id}`;
      await tx`delete from participants where session_id = ${row.id}`;
      await tx`delete from sessions where id = ${row.id}`;
    });
  }
  return { deleted: batch.length, more: rows.length > limit };
}

/** Есть что сохранить в «Историю игр»: таблица не пуста (у вечера из блоков — и счёт прошлых блоков). */
function hasResultBoard(row: SessionRow): boolean {
  if (Object.keys(normalizeBoard(row.leaderboard)).length > 0) return true;
  const program = parseProgram(row.program ?? null);
  return program !== null && Object.keys(program.totals ?? {}).length > 0;
}

async function saveResult(db: Sql | TransactionSql, row: SessionRow, participantsCount: number, replace: boolean, until = Date.now()): Promise<void> {
  // В транзакции и вне её запросы пишутся одинаково.
  const sql = db as Sql;
  // Вечер из блоков, закрытый посреди блока («Игры сейчас», автоочистка): в историю — общий счёт вечера.
  const program = parseProgram(row.program ?? null);
  const current = normalizeBoard(row.leaderboard);
  const totalBoard: Leaderboard =
    program?.at === "block"
      ? Object.fromEntries(Object.entries(current).map(([pid, e]) => [pid, { ...e, score: (program.totals[pid] ?? 0) + e.score }]))
      : current;
  const board = sql.json(compactBoard(totalBoard) as never);
  const mechanic = program ? EVENING_MECHANIC : row.mechanic;
  const title = row.game_title.slice(0, 80);
  // Начало вечера — первый гость; без него — «Начать игру». Перерывы — до момента сохранения.
  const started = row.event_started_at ?? row.started_at ?? null;
  const pauses = breakStats(parseBreaks(row.breaks), until);
  if (replace) {
    await sql`
      insert into results (id, host_id, code, game_title, mechanic, theme_id, play_mode, played_at, participants_count, board, started_at, finished_at, breaks_ms, breaks_count)
      values (${row.id}, ${row.host_id}, ${row.code}, ${title}, ${mechanic}, ${row.theme_id}, ${row.play_mode},
              ${row.created_at}, ${participantsCount}, ${board}, ${started}, now(), ${pauses.ms}, ${pauses.count})
      on conflict (id) do update set participants_count = excluded.participants_count, board = excluded.board,
        started_at = excluded.started_at, finished_at = coalesce(results.finished_at, excluded.finished_at),
        breaks_ms = excluded.breaks_ms, breaks_count = excluded.breaks_count, saved_at = now()`;
  } else {
    await sql`
      insert into results (id, host_id, code, game_title, mechanic, theme_id, play_mode, played_at, participants_count, board, started_at, breaks_ms, breaks_count)
      values (${row.id}, ${row.host_id}, ${row.code}, ${title}, ${mechanic}, ${row.theme_id}, ${row.play_mode},
              ${row.created_at}, ${participantsCount}, ${board}, ${started}, ${pauses.ms}, ${pauses.count})
      on conflict (id) do nothing`;
  }
}

// ------------------------------------------------------------------ маршруты

export function registerLive(app: FastifyInstance, options: LiveOptions): Hub {
  const { sql } = options;
  const now = options.now ?? Date.now;
  const keepAliveMs = options.keepAliveMs ?? 25_000;
  const hub = new Hub();
  const codeMissesByDevice = new WindowLimiter(20, 10 * 60_000);
  const codeMissesByIp = new WindowLimiter(200, 10 * 60_000);
  // «Вы уже играли?»: не больше 5 попыток с телефона и 60 на игру за 10 минут.
  const claimsByDevice = new WindowLimiter(5, 10 * 60_000);
  const claimsBySession = new WindowLimiter(60, 10 * 60_000);
  /** Последнее сообщение экрана зала по каждой сессии (см. `/screen`). */
  const screens = new Map<string, ScreenStatus>();
  // Когда пульт последний раз спрашивал о себе экран (раз в 10 с, пока открыт): экран зала у ведущего и студия
  // предупреждают «Пульт не открыт» (паспорт общей части, Н-5). Только память; после перезапуска — отсчёт с запуска.
  const pults = new Map<string, number>();
  const pultsSince = now();
  const pultQuiet = (sessionId: string, at: number, quietMs = PULT_QUIET_MS) => (pults.get(sessionId) ?? pultsSince) < at - quietMs;
  /** Голоса зала по QR: сессия → шаг и голос каждого устройства (последний голос считается). */
  const audience = new Map<string, { step: number; votes: Map<string, number> }>();
  /**
   * Открытые потоки событий. Остановка приложения (`preClose`) закрывает их до закрытия сервера: иначе Fastify ждал бы
   * их окончания (сервер закрывается раньше хуков onClose) и приложение висело бы до принудительной остановки.
   * Браузер переподключится к новой версии сам.
   */
  // Поток → его закрытие (отписка от Hub и «я жив»): при остановке сначала отписка, потом конец ответа — событие Hub,
  // пришедшее после, в закрытый ответ уже не пишется. Потоки, открытые после начала остановки, сразу получают 503.
  const openStreams = new OpenStreams<FastifyReply["raw"]>();
  app.addHook("preClose", async () => openStreams.closeAll());

  app.register(async (api) => {
    api.addHook("onRequest", apiGuard(options.isSite));

    function fail(reply: FastifyReply, status: number, code: string) {
      return reply.code(status).send({ error: code });
    }

    async function requireIdentity(request: FastifyRequest, reply: FastifyReply): Promise<Identity | null> {
      const who = await identityOf(sql, request, reply);
      if (!who) fail(reply, 401, "unauthenticated");
      return who;
    }

    const actor = (who: Identity) => (who.user ? actorOf(who.user) : null);
    const viewer = (who: Identity, hostId: string): SessionViewer => ({
      uid: who.uid,
      full: permissions.canControlSession(who.uid, { hostId }) || permissions.isAdmin(actor(who)),
    });

    async function loadSession(id: string): Promise<SessionRow | null> {
      if (!ID.test(id)) return null;
      const rows = await sql<SessionRow[]>`select ${sql(SESSION_COLUMNS)}, version::int as version from sessions where id = ${id}`;
      return rows[0] ?? null;
    }

    /** Сессия, которой управляет этот ведущий; иначе ответ уже отправлен. */
    async function hostedSession(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): Promise<{ who: Identity; row: SessionRow } | null> {
      const who = await requireIdentity(request, reply);
      if (!who) return null;
      const row = await loadSession(request.params.id);
      if (!row) {
        fail(reply, 404, "not-found");
        return null;
      }
      if (!permissions.canControlSession(who.uid, { hostId: row.host_id })) {
        fail(reply, 403, "permission-denied");
        return null;
      }
      return { who, row };
    }

    // Управляемое командное лобби (`teamLobby.ts`): у сессий без `team_formation` прежние запросы ниже не меняются.
    const lobby = createTeamLobby({
      sql,
      hub,
      now,
      phaseOf: (state) => normalizeState(state).phase,
      stageOf: (state) => normalizeState(state).stage,
      fail,
      requireIdentity,
      loadSession,
      stream,
      publishParticipant,
      publishSession: async (sessionId) => {
        const fresh = await loadSession(sessionId);
        // Полный снимок существует только внутри сервера; поток сессии выдаёт каждому свою часть.
        if (fresh) hub.publish(`session:${sessionId}`, { type: "snapshot", session: sessionOf(fresh, { uid: fresh.host_id, full: true }) });
      },
    });
    lobby.register(api);
    api.addHook("onClose", async () => lobby.close());

    /** Кто может завершить: ведущий игры и владелец — любую; помощник владельца — только брошенную (`staleOnly`). */
    async function finishableSession(
      request: FastifyRequest<{ Params: { id: string } }>,
      reply: FastifyReply,
    ): Promise<{ who: Identity; row: SessionRow; staleOnly: boolean } | null> {
      const who = await requireIdentity(request, reply);
      if (!who) return null;
      const row = await loadSession(request.params.id);
      if (!row) {
        fail(reply, 404, "not-found");
        return null;
      }
      if (permissions.canControlSession(who.uid, { hostId: row.host_id }) || permissions.isAdmin(actor(who))) return { who, row, staleOnly: false };
      if (permissions.canSeeAllSessions(actor(who))) return { who, row, staleOnly: true };
      fail(reply, 403, "permission-denied");
      return null;
    }

    /** Одно изменение сессии под блокировкой строки; рассылка — после записи. */
    async function change(
      sessionId: string,
      update: (state: SessionState, board: Leaderboard) => CheckedChange | null | "conflict",
      opts: {
        staleOnly?: boolean;
        /** Ещё записи в той же транзакции, после записи сессии (итоги и баллы при «Завершить игру», паспорт общей части, Н-8). */
        after?: (tx: TransactionSql, row: SessionRow, at: number) => Promise<void>;
      } = {},
    ): Promise<"ok" | "missing" | "conflict"> {
      const event = await sql.begin(async (tx) => {
        const rows = await tx<(SessionRow & { stale: boolean })[]>`
          select ${tx(SESSION_COLUMNS)}, version::int as version,
                 (state->>'phase' in ('lobby', 'playing') and updated_at < now() - interval '12 hours') as stale
          from sessions where id = ${sessionId} for update`;
        const row = rows[0];
        if (!row) return null;
        // Брошенность проверяется под блокировкой строки: ведущий вернулся к игре — помощник её не завершит.
        if (opts.staleOnly && !row.stale) return "conflict" as const;
        const state = normalizeState(row.state);
        const board = normalizeBoard(row.leaderboard);
        const checked = update(state, board);
        if (checked === "conflict") return "conflict" as const;
        if (!checked) return null;
        // Пульт посчитал очки по списку ответов и закрывает вопрос: пока он считал, пришёл ещё ответ — отказ, пульт
        // возьмёт свежий список и повторит. Ответ пишется под `for share` этой же строки, поэтому здесь видны все
        // принятые ответы, а новые ждут конца записи и попадут уже в закрытый вопрос.
        const mark = checked.expect?.answers;
        if (mark) {
          // Сумма времён (по модулю `ANSWERS_SUM_MOD` = 1 000 000 000, как `answersMark`) ловит ответ, заменённый другим с более ранним временем:
          // число ответов и последний при этом те же.
          const [seen] = await tx<{ count: number; last: Date | null; sum: string }[]>`
            select count(*)::int as count, max(submitted_at) as last,
              coalesce(sum(round(extract(epoch from submitted_at) * 1000)::bigint % 1000000000), 0)::text as sum
            from answers where session_id = ${sessionId} and step = ${mark.step}`;
          const last = seen?.last ? seen.last.getTime() : null;
          if ((seen?.count ?? 0) !== mark.count || last !== mark.last || (seen?.sum ?? "0") !== String(mark.sum)) return "conflict" as const;
        }
        const at = now();
        const next = applyChange(state, board, checked, at, row.mechanic);
        const starting = state.phase !== "playing" && next.state.phase === "playing";
        // Перерывы вечера — по слайду «Перерыв» на экране зала.
        const before = parseBreaks(row.breaks);
        const breaks = trackBreaks(before, state.slide ?? null, next.state.slide ?? null, at);
        const breaksChanged = JSON.stringify(breaks) !== JSON.stringify(before);
        const [updated] = await tx<{ version: number }[]>`
          update sessions set state = ${tx.json(next.state as never)}, leaderboard = ${tx.json(next.leaderboard as never)},
            -- Музыка и слайды после финиша не возвращают убранную из списка игру.
            version = version + 1, updated_at = now(), hidden_at = case when ${next.state.phase === "finished"} then hidden_at else null end,
            -- «Начать игру» (любым путём: /apply или /phase) — начало игры для баллов ведущего.
            started_at = case when ${starting} then coalesce(started_at, ${new Date(at)}) else started_at end,
            -- Вечер без гостей с телефонами начинается с «Начать игру».
            event_started_at = case when ${starting} then coalesce(event_started_at, ${new Date(at)}) else event_started_at end,
            breaks = case when ${breaksChanged} then ${tx.json(breaks as never)} else breaks end
          where id = ${sessionId} returning version::int as version`;
        if (opts.after) await opts.after(tx, { ...row, state: next.state, leaderboard: next.leaderboard, breaks }, at);
        // Подписчикам — изменённые записи таблицы целиком (с прибавкой и новым именем).
        const changed: Record<string, LeaderboardEntry | null> = { ...checked.leaderboard };
        for (const pid of [...Object.keys(checked.addScore ?? {}), ...Object.keys(checked.rename ?? {}), ...Object.keys(checked.patch ?? {})]) {
          changed[pid] = next.leaderboard[pid] ?? null;
        }
        return { type: "patch", version: updated?.version ?? row.version + 1, state: next.state, leaderboard: changed };
      });
      if (event === "conflict") return "conflict";
      if (!event) return "missing";
      hub.publish(`session:${sessionId}`, event);
      return "ok";
    }

    // ---------------------------------------------------------------- часы

    api.get("/api/time", async () => ({ now: now() }));

    // ---------------------------------------------------------------- сессии

    api.post<{ Body: unknown }>("/api/sessions", { bodyLimit: PROGRAM_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      if (!who.user || !permissions.canCreateSession(actor(who))) return fail(reply, 403, "permission-denied");
      const body = isRecord(request.body) ? request.body : {};
      const id = typeof body.id === "string" && ID.test(body.id) ? body.id : null;
      if (!id) return fail(reply, 400, "invalid-argument");
      const existing = await loadSession(id);
      if (existing) {
        // Повтор после обрыва связи — та же сессия.
        return existing.host_id === who.uid ? { id, code: existing.code } : fail(reply, 409, "already-exists");
      }
      const text = (value: unknown, max: number) => (typeof value === "string" && value.length <= max ? value : "");
      const state = { ...normalizeState({}), phase: "lobby" };
      // Мероприятие из блоков: игра сессии — первый блок, остальные снимки ждут в программе.
      let program: StoredProgram | null = null;
      let mechanic = typeof body.mechanic === "string" ? body.mechanic : null;
      let snapshot: unknown = body.gameSnapshot ?? null;
      if (body.program !== undefined && body.program !== null) {
        const raw = isRecord(body.program) ? body.program : {};
        const blocks = (Array.isArray(raw.blocks) ? raw.blocks : []).filter(isRecord);
        const valid = blocks.every((b) => typeof b.mechanic === "string" && b.mechanic.length > 0 && b.mechanic.length <= 40 && isRecord(b.snapshot));
        if (!valid || blocks.length < PROGRAM_LIMITS.minBlocks || blocks.length > PROGRAM_LIMITS.maxBlocks) return fail(reply, 400, "invalid-argument");
        // «Олимп», «Бубликатор» и сам вечер блоком не ставятся (студия их не предлагает; здесь — на случай старой вкладки).
        if (blocks.some((b) => NOT_IN_EVENING.has(b.mechanic as string))) return fail(reply, 400, "invalid-argument");
        program = newProgram(
          text(raw.title, PROGRAM_LIMITS.title) || text(body.gameTitle, PROGRAM_LIMITS.title),
          blocks.map((b) => ({
            title: text(b.title, PROGRAM_LIMITS.title),
            mechanic: b.mechanic as string,
            gameId: typeof b.gameId === "string" && ID.test(b.gameId) ? b.gameId : null,
            snapshot: b.snapshot,
          })),
        );
        mechanic = program.blocks[0]?.mechanic ?? null;
        snapshot = program.snapshots[0] ?? null;
      }
      const branding = options.brandings === false ? null : parseBranding(body.branding ?? null);
      // Командное лобби (ТЗ 7.1): только в режиме команд; неверные настройки — отказ, а не молчаливое прежнее лобби.
      const playMode = body.playMode === "teams" ? "teams" : "solo";
      let formation = null;
      // Выключено на этом сервере или «Олимп» (ТЗ 11) — прежнее лобби, что бы ни прислал браузер (старая вкладка).
      const lobbyAllowed = options.teamLobby !== false && !NO_TEAM_LOBBY.has(mechanic ?? "");
      const askedFormation = !lobbyAllowed || (isRecord(body.teamFormation) && body.teamFormation.mode === "legacy") ? null : body.teamFormation;
      if (askedFormation !== undefined && askedFormation !== null) {
        formation = playMode === "teams" ? newFormation(askedFormation) : null;
        if (!formation) return fail(reply, 400, "invalid-argument");
      }
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = generateSessionCode();
        // Код занят незавершённой сессией — уникальный индекс не даст записать, пробуем другой.
        const rows = await sql`
          insert into sessions (id, code, host_id, game_id, game_title, mechanic, game_snapshot, theme_id, play_mode, screen_mode, state, program, branding, team_formation)
          values (${id}, ${code}, ${who.uid}, ${typeof body.gameId === "string" ? body.gameId : null}, ${text(body.gameTitle, 200)},
                  ${mechanic}, ${sql.json(snapshot as never)},
                  ${text(body.themeId, 40) || "joyrest"}, ${playMode},
                  ${body.screenMode === "remote" || body.screenMode === "none" ? body.screenMode : "laptop"}, ${sql.json(state as never)},
                  ${program ? sql.json(program as never) : null}, ${branding ? sql.json(branding as never) : null},
                  ${formation ? sql.json(formation as never) : null})
          on conflict do nothing returning id`;
        if (rows.length > 0) return { id, code };
        const again = await loadSession(id);
        if (again) return again.host_id === who.uid ? { id, code: again.code } : fail(reply, 409, "already-exists");
      }
      return fail(reply, 503, "unavailable");
    });

    api.get<{ Params: { code: string }; Querystring: { host?: string } }>("/api/sessions/by-code/:code", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const code = request.params.code;
      if (!CODE.test(code)) return fail(reply, 404, "not-found");
      const host = request.query.host;
      if (host !== undefined) {
        // Пульт: своя сессия с этим кодом, в том числе завершённая.
        if (host !== who.uid) return fail(reply, 403, "permission-denied");
        const rows = await sql<SessionRow[]>`
          select ${sql(SESSION_COLUMNS)}, version::int as version from sessions
          where code = ${code} and host_id = ${host} order by (phase <> 'finished') desc, created_at desc limit 1`;
        return rows[0] ? sessionOf(rows[0], viewer(who, rows[0].host_id)) : fail(reply, 404, "not-found");
      }
      // Гости и экран зала: по коду — только незавершённая сессия. Перебор кодов ограничен числом
      // промахов: 20 за 10 минут на устройство, 200 на адрес (весь зал за одним Wi‑Fi не промахивается).
      const at = now();
      if (!codeMissesByDevice.allowed(who.uid, at) || !codeMissesByIp.allowed(request.ip, at)) {
        return fail(reply, 429, "resource-exhausted");
      }
      const rows = await sql<SessionRow[]>`
        select ${sql(SESSION_COLUMNS)}, version::int as version from sessions
        where code = ${code} and phase in ('lobby', 'playing') order by created_at desc limit 1`;
      if (rows[0]) return sessionOf(rows[0], viewer(who, rows[0].host_id));
      codeMissesByDevice.take(who.uid, at);
      codeMissesByIp.take(request.ip, at);
      return fail(reply, 404, "not-found");
    });

    api.get<{ Querystring: { host?: string } }>("/api/sessions", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const host = request.query.host ?? "";
      if (!ID.test(host)) return fail(reply, 400, "invalid-argument");
      if (host !== who.uid && !permissions.isAdmin(actor(who))) return fail(reply, 403, "permission-denied");
      const rows = await sql<SessionRow[]>`
        select ${sql(SESSION_COLUMNS)}, version::int as version from sessions where host_id = ${host} order by created_at desc limit 50`;
      return rows.map((row) => sessionOf(row, viewer(who, row.host_id)));
    });

    // «Игры сейчас»: идущие и ждущие гостей игры плюс две последние завершённые у каждого ведущего —
    // ведущему свои, владельцу все. Без снимка игры и таблицы (лёгкий список для студии).
    api.get("/api/sessions/overview", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      if (!who.user) return fail(reply, 403, "permission-denied");
      const all = permissions.canSeeAllSessions(actor(who));
      const rows = await sql<
        { id: string; code: string; host_id: string; host_name: string | null; game_title: string; mechanic: string | null; phase: string; screen_mode: string; players: number; created_at: Date; updated_at: Date; started_at: Date | null; stale: boolean; finished_at: Date | null; plan_end: Date | null; plan_title: string | null }[]
      >`
        select s.id, s.code, s.host_id, u.name as host_name, s.game_title, s.mechanic, s.phase, s.screen_mode, s.created_at, s.updated_at, s.started_at,
               (s.phase in ('lobby', 'playing') and s.updated_at < now() - interval '12 hours') as stale,
               (select count(*)::int from participants p where p.session_id = s.id and p.kind = 'player') as players,
               (select r.finished_at from results r where r.id = s.id) as finished_at,
               plan.ends_at as plan_end, plan.title as plan_title
        from (
          select *, row_number() over (partition by host_id, phase = 'finished' order by updated_at desc) as n
          from sessions
          where (${all}::boolean or host_id = ${who.uid}) and created_at > now() - interval '30 days' and hidden_at is null
        ) s
        left join users u on u.id = s.host_id
        -- Мероприятие этого ведущего в планировщике на этот вечер (игру открыли за 3 часа до начала и до конца): по нему
        -- «Игры сейчас» считают, сколько игра идёт сверх плана (решение владельца 22 октября 2026).
        left join lateral (
          select e.ends_at, e.title from events e
          where e.host_id = s.host_id and e.cancelled_at is null
            and s.created_at between e.starts_at - interval '3 hours' and e.ends_at
          order by abs(extract(epoch from (e.starts_at - s.created_at))) limit 1
        ) plan on true
        where s.phase in ('lobby', 'playing') or s.n <= 2
        order by s.updated_at desc
        limit 300`;
      reply.header("Cache-Control", "no-store");
      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        hostId: r.host_id,
        hostName: r.host_name ?? "",
        gameTitle: r.game_title,
        mechanic: r.mechanic,
        phase: PHASES.has(r.phase as SessionPhase) ? r.phase : "lobby",
        screenMode: r.screen_mode,
        players: r.players,
        createdAt: r.created_at.getTime(),
        updatedAt: r.updated_at.getTime(),
        startedAt: r.started_at ? r.started_at.getTime() : null,
        stale: r.stale,
        // Идёт или ждёт гостей, а пульт закрыт: «Пульт не открыт — откройте пульт» (Н-5).
        pultQuiet: (r.phase === "lobby" || r.phase === "playing") && !r.stale && pultQuiet(r.id, now()),
        // Завершена: время из итогов, без итогов — последнее действие пульта.
        finishedAt: r.phase === "finished" ? (r.finished_at ?? r.updated_at).getTime() : null,
        planEnd: r.plan_end ? r.plan_end.getTime() : null,
        planTitle: r.plan_title ?? "",
      }));
    });

    // «Убрать из списка»: завершённая или брошенная (12 часов без действий) игра пропадает из «Игр сейчас».
    // Ведущий — свою, владелец — любую. Идущую сначала завершают.
    api.post<{ Params: { id: string } }>("/api/sessions/:id/hide", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who?.user) return who ? fail(reply, 403, "permission-denied") : reply;
      const row = await loadSession(request.params.id);
      if (!row) return fail(reply, 404, "not-found");
      const full = permissions.canDeleteSession(actor(who), { hostId: row.host_id });
      // Помощник владельца убирает чужую игру, только если она брошена (12 часов без действий и не завершена).
      if (!full && !permissions.canSeeAllSessions(actor(who))) return fail(reply, 403, "permission-denied");
      const rows = await sql`
        update sessions set hidden_at = now()
        where id = ${row.id}
          and (${full}::boolean and (phase = 'finished' or updated_at < now() - interval '12 hours')
               or phase in ('lobby', 'playing') and updated_at < now() - interval '12 hours')
        returning id`;
      if (rows.length === 0) return fail(reply, 409, "failed-precondition");
      return { ok: true };
    });

    api.get<{ Params: { id: string }; Querystring: { since?: string } }>("/api/sessions/:id", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const row = await loadSession(request.params.id);
      if (!row) return fail(reply, 404, "not-found");
      // Опрос без потока: не изменилось — пустой ответ.
      if (request.query.since !== undefined && Number(request.query.since) === row.version) return reply.code(204).send();
      return sessionOf(row, viewer(who, row.host_id));
    });

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/apply", { bodyLimit: SMALL_BODY * 8 }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const checked = checkChange(request.body);
      if (!checked) return fail(reply, 400, "invalid-argument");
      const result = await change(hosted.row.id, (state) =>
        !meetsExpect(state, checked.expect) || (state.phase === "finished" && !allowedAfterFinish(checked)) ? "conflict" : checked,
      );
      // Игра ушла вперёд (второй пульт, двойное касание) — пульт получит свежее состояние и не повторит.
      if (result === "conflict") return fail(reply, 409, "failed-precondition");
      return { ok: true };
    });

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/phase", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const phase = isRecord(request.body) ? request.body.phase : null;
      if (!PHASES.has(phase as SessionPhase)) return fail(reply, 400, "invalid-argument");
      // «playing» сбрасывает игру к началу — только из лобби: повтор или старый запрос не обнулит идущую игру.
      const result = await change(hosted.row.id, (state) =>
        phase === "playing" && state.phase !== "lobby" ? "conflict" : { state: phase === "playing" ? PLAYING_RESET : { phase: phase as SessionPhase }, leaderboard: {} },
      );
      if (result === "conflict") return { ok: true };
      // «Начать игру» — отсюда считаются 40 минут для баллов ведущего (первый раз).
      if (phase === "playing") {
        await sql`update sessions set started_at = coalesce(started_at, ${new Date(now())}) where id = ${hosted.row.id}`;
      }
      return { ok: true };
    });

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/leaderboard", { bodyLimit: SMALL_BODY * 8 }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const entries = isRecord(request.body) ? request.body.entries : null;
      const checked = checkChange({ leaderboard: entries });
      if (!checked || Object.values(checked.leaderboard).some((e) => e === null)) return fail(reply, 400, "invalid-argument");
      // Новые участники — целиком. У записанных меняются только имя и капитан (смена капитана,
      // переименование), очки и остальное не трогаются: запоздавший запрос их не затрёт.
      if (Object.keys(checked.leaderboard).length > 0) {
        await change(hosted.row.id, (_state, board) => {
          const fresh: Record<string, LeaderboardEntry> = {};
          for (const [pid, entry] of Object.entries(checked.leaderboard)) {
            if (!entry) continue;
            const current = board[pid];
            if (!current) {
              fresh[pid] = entry;
              continue;
            }
            const next: LeaderboardEntry = { ...current, name: entry.name };
            if (entry.captainUid !== undefined) next.captainUid = entry.captainUid;
            if (next.name !== current.name || next.captainUid !== current.captainUid) fresh[pid] = next;
          }
          return Object.keys(fresh).length > 0 ? { state: {}, leaderboard: fresh } : null;
        });
      }
      return { ok: true };
    });

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/finish", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      // Завершить может ведущий игры, а владелец — любую (брошенную игру ведущего из «Игр сейчас»).
      const hosted = await finishableSession(request, reply);
      if (!hosted) return reply;
      const count = isRecord(request.body) ? request.body.participantsCount : 0;
      let participantsCount = Number.isInteger(count) && (count as number) >= 0 ? (count as number) : 0;
      if (hosted.row.host_id !== hosted.who.uid) {
        // Чужую игру завершают из «Игр сейчас» — число телефонов считает сервер.
        const [n] = await sql<{ n: number }[]>`select count(*)::int as n from participants where session_id = ${hosted.row.id} and kind = 'player'`;
        participantsCount = n?.n ?? 0;
      }
      // Последнее действие пульта до завершения: брошенная игра, которую закрыли через сутки, не
      // «шла» сутки — баллы ведущему считаются до него.
      const [last] = await sql<{ updated_at: Date }[]>`select updated_at from sessions where id = ${hosted.row.id}`;
      const wasLobby = normalizeState(hosted.row.state).phase === "lobby";
      // Вечер из блоков закрывают посреди блока («Игры сейчас», «Завершить вечер досрочно»): сначала итоги блока и
      // общий счёт — экран, телефоны и история увидят вечер целиком.
      // Помощник владельца закрывает только брошенный вечер: брошенность проверяется в том же переходе под
      // блокировкой строки — идущий вечер ведущего не уходит к итогам (ревью 29 октября 2026: раньше переход
      // случался до проверки, а 403 приходил уже после).
      // Решение «брошен» принято один раз — под блокировкой в переходе вечера; закрытие следом его не перепроверяет,
      // иначе ведущий, нажавший что-то ровно между двумя шагами, оставил бы вечер наполовину закрытым.
      let evening = false;
      if (parseProgram(hosted.row.program ?? null)?.at === "block" && !wasLobby) {
        const moved = await moveEvening(hosted.row.id, "final", null, false, hosted.staleOnly);
        if (moved === "active") return fail(reply, 403, "permission-denied");
        evening = moved === "ok";
      }
      // Игровая комната дописывает снимок и последние отметки «играл в раунде» до подсчёта баллов (вне транзакции:
      // комната пишет своими запросами).
      await hub.flush(hosted.row.id);
      // Фаза, итоги и баллы ведущему — одной транзакцией (паспорт общей части, Н-8): не бывает «игра завершена, а в
      // истории её нет». Итоги — по таблице на сервере, а не по присланной.
      const done = await change(hosted.row.id, () => ({ state: { phase: "finished", peek: null }, leaderboard: {} }), {
        staleOnly: hosted.staleOnly && !evening,
        after: async (tx, row, at) => {
          // Никто не играл (таблица пуста — в лобби или «Начать игру» без гостей) — в «Историю игр» пустую строку не
          // пишем; пульт так и говорит: «в историю не попала» (Н-14). Баллы ведущему считаются по телефонам и ответам на
          // сервере, а не по таблице (пульт мог не успеть внести гостей), — как раньше.
          if (hasResultBoard(row)) await saveResult(tx, row, participantsCount, true, at);
          const end = Math.min(at, (last?.updated_at.getTime() ?? at) + 15 * 60_000);
          await awardGamePoints(tx as unknown as Sql, row.id, end);
        },
      });
      if (done === "conflict") return fail(reply, 403, "permission-denied");
      if (done === "missing") return fail(reply, 404, "not-found");
      return { ok: true };
    });

    /**
     * Переход вечера из блоков под блокировкой строки (см. `/program`). `from: null` — текущий блок (закрытие
     * вечера из «Игр сейчас»); `touch: false` — не двигать `updated_at` (брошенность игры проверяется после).
     * `staleOnly` — помощник владельца: переход только у брошенной игры (12 часов без действий), иначе `active`.
     */
    async function moveEvening(
      sessionId: string,
      action: ProgramAction,
      from: number | null,
      touch: boolean,
      staleOnly = false,
    ): Promise<"ok" | "missing" | "conflict" | "active"> {
      const outcome = await sql.begin(async (tx) => {
        const rows = await tx<(SessionRow & { stale: boolean })[]>`
          select ${tx(SESSION_COLUMNS)}, version::int as version,
                 (state->>'phase' in ('lobby', 'playing') and updated_at < now() - interval '12 hours') as stale
          from sessions where id = ${sessionId} for update`;
        const row = rows[0];
        if (!row) return "missing" as const;
        if (staleOnly && !row.stale) return "active" as const;
        const parsed = parseProgram(row.program ?? null);
        const state = normalizeState(row.state);
        if (!parsed || state.phase !== "playing") return "conflict" as const;
        const stored: StoredProgram = { ...parsed, snapshots: storedSnapshots(row.program) };
        const move = moveProgram(stored, normalizeBoard(row.leaderboard), action, from ?? parsed.index);
        if (!move) return "conflict" as const;
        // Новая игра с первого шага; музыка, микшер и названия команд остаются, слайд и таблица поверх — уходят.
        const nextState: SessionState = { ...state, ...PLAYING_RESET, startedAt: null, cue: null, slide: null, peek: null } as SessionState;
        // Слайд «Перерыв» уходит вместе со сменой блока — перерыв вечера закрывается сейчас.
        const breaks = trackBreaks(parseBreaks(row.breaks), state.slide ?? null, null, now());
        // Шаги прошлого блока — в архив: блок k получает шаги −(шаг + 1) − 100000·(k + 1).
        const archived = await tx<{ step: number }[]>`
          update answers set step = -(step + 1) - ${100_000 * (parsed.index + 1)}
          where session_id = ${row.id} and step >= 0 returning step`;
        await tx`
          update sessions set state = ${tx.json(nextState as never)}, leaderboard = ${tx.json(move.leaderboard as never)},
            mechanic = ${move.mechanic}, game_snapshot = ${tx.json(move.snapshot as never)}, program = ${tx.json(move.program as never)},
            breaks = ${tx.json(breaks as never)}, version = version + 1,
            updated_at = case when ${touch} then now() else updated_at end, hidden_at = null
          where id = ${row.id}`;
        await tx`delete from team_suggestions where session_id = ${row.id}`;
        const steps = [...new Set(archived.map((x) => -(x.step + 100_000 * (parsed.index + 1)) - 1))];
        const fresh = await tx<SessionRow[]>`select ${tx(SESSION_COLUMNS)}, version::int as version from sessions where id = ${row.id}`;
        // Внутренний полный снимок: перед отправкой каждый поток персонализирует его отдельно.
        return { session: fresh[0] ? sessionOf(fresh[0], { uid: row.host_id, full: true }) : null, steps };
      });
      if (outcome === "missing" || outcome === "conflict" || outcome === "active") return outcome;
      // Голоса «помощи зала» прошлого блока не переходят в новый (шаги снова с нуля).
      audience.delete(sessionId);
      for (const step of outcome.steps) hub.publish(`answers:${sessionId}`, { type: "clear", step });
      // Механика и снимок сменились — всем свежий снимок сессии.
      if (outcome.session) hub.publish(`session:${sessionId}`, { type: "snapshot", session: outcome.session });
      return "ok";
    }

    // Мероприятие из блоков: «Завершить блок» (перерыв), «Начать блок N», «Итоги вечера». Одно изменение под
    // блокировкой строки: итоги блока в программу, таблица (очки блока или вечера), механика и снимок
    // следующей игры, игра с первого шага. Ответы прошлого блока уходят в архив (шаги < 0): они остаются для
    // баллов ведущего, но не мешают шагам новой игры.
    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/program", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const body = isRecord(request.body) ? request.body : {};
      const action = body.action;
      const from = body.from;
      if ((action !== "break" && action !== "next" && action !== "final") || !Number.isInteger(from)) return fail(reply, 400, "invalid-argument");
      const result = await moveEvening(hosted.row.id, action, from as number, true);
      if (result === "missing") return fail(reply, 404, "not-found");
      // Повтор, второй пульт или игра уже ушла дальше — пульт получит свежее состояние.
      if (result === "conflict") return fail(reply, 409, "failed-precondition");
      return { ok: true };
    });

    // Автоочистка: при входе admin в /admin удаляются сессии старше 30 дней вместе с участниками
    // и ответами. Незавершённую игру с участниками сначала сохраняем в историю.
    api.post<{ Body: unknown }>("/api/sessions/cleanup", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      if (!permissions.canCleanupSessions(actor(who))) return fail(reply, 403, "permission-denied");
      const asked = isRecord(request.body) && typeof request.body.cutoff === "number" ? request.body.cutoff : 0;
      // Не свежее срока хранения, даже если браузер попросил иначе.
      const cutoff = new Date(Math.min(asked, retentionCutoff(now())));
      const report = await expireSessions(sql, cutoff);
      request.log.info({ cleanup: report.deleted }, "sessions cleanup");
      return report;
    });

    // ---------------------------------------------------------------- участники

    async function loadParticipant(sessionId: string, pid: string): Promise<ParticipantRow | null> {
      if (!ID.test(pid)) return null;
      const rows = await sql<ParticipantRow[]>`
        select ${sql(PARTICIPANT_COLUMNS)} from participants where session_id = ${sessionId} and id = ${pid}`;
      return rows[0] ?? null;
    }

    function publishParticipant(sessionId: string, row: ParticipantRow | null, removed?: string) {
      hub.publish(`participants:${sessionId}`, row ? { type: "upsert", participant: participantOf(row) } : { type: "remove", id: removed });
    }

    api.get<{ Params: { id: string } }>("/api/sessions/:id/participants", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const rows = await sql<ParticipantRow[]>`select ${sql(PARTICIPANT_COLUMNS)} from participants where session_id = ${hosted.row.id}`;
      return rows.map(participantOf);
    });

    api.get<{ Params: { id: string; pid: string } }>("/api/sessions/:id/participants/:pid", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const session = await loadSession(request.params.id);
      const managed = session ? lobby.formationOf(session) !== null : false;
      // Управляемое лобби: чужие составы и связь не раскрываются — только свой участник или ведущему (ТЗ 13.1).
      if (session && !permissions.canReadParticipant(who.uid, { hostId: session.host_id }, request.params.pid, managed)) {
        return fail(reply, 403, "permission-denied");
      }
      const row = await loadParticipant(request.params.id, request.params.pid);
      if (!row) return fail(reply, 404, "not-found");
      const participant = participantOf(row);
      // «Не хочу быть капитаном» видят только сам гость и ведущий.
      if (participant.noCaptain && who.uid !== row.id && !(session && permissions.canControlSession(who.uid, { hostId: session.host_id }))) {
        delete participant.noCaptain;
      }
      return participant;
    });

    api.get<{ Params: { id: string } }>("/api/sessions/:id/teams", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const session = await loadSession(request.params.id);
      if (session && lobby.formationOf(session)) return lobby.listTeams(session.id);
      const rows = await sql<ParticipantRow[]>`
        select ${sql(PARTICIPANT_COLUMNS)} from participants where session_id = ${request.params.id} and kind = 'team'`;
      return rows.map(participantOf).sort((a, b) => a.name.localeCompare(b.name, "ru"));
    });

    /** Есть ли команда с таким id в этой сессии. */
    async function isTeam(sessionId: string, teamId: string): Promise<boolean> {
      const row = await loadParticipant(sessionId, teamId);
      return row?.kind === "team";
    }

    api.post<{ Params: { id: string; pid: string }; Body: unknown }>("/api/sessions/:id/participants/:pid/join", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const { id, pid } = request.params;
      // Телефон гостя — участник с id = uid: повторный вход не создаёт дубль.
      if (pid !== who.uid) return fail(reply, 403, "permission-denied");
      const session = await loadSession(id);
      if (!session) return fail(reply, 404, "not-found");
      if (normalizeState(session.state).phase === "finished") return fail(reply, 403, "permission-denied");
      const body = isRecord(request.body) ? request.body : {};
      if (lobby.formationOf(session)) {
        const joined = await lobby.join(reply, who, session.id, body);
        if (!joined) return reply;
        // Первый гость — начало вечера (CLAUDE.md, «Время вечера»); дальше не перезаписывается.
        if (joined.created) await sql`update sessions set event_started_at = now() where id = ${id} and event_started_at is null`;
        // `teamId: null` во время игры — мест нет, гость ждёт ведущего (ТЗ 9.2).
        return { ok: true, teamId: joined.teamId };
      }
      const teamId = typeof body.teamId === "string" ? body.teamId : null;
      if (!validName(body.name) || (teamId !== null && !(await isTeam(id, teamId)))) return fail(reply, 400, "invalid-argument");
      const existing = await loadParticipant(id, pid);
      if (existing && existing.kind !== "player") return fail(reply, 403, "permission-denied");
      const [row] = await sql<ParticipantRow[]>`
        insert into participants (session_id, id, name, kind, team_id, captain_uid)
        values (${id}, ${pid}, ${body.name}, 'player', ${teamId}, ${who.uid})
        on conflict (session_id, id) do update set name = excluded.name, team_id = excluded.team_id
        returning ${sql(PARTICIPANT_COLUMNS)}`;
      // Первый гость — начало вечера (CLAUDE.md, «Время вечера»); дальше не перезаписывается.
      if (!existing) await sql`update sessions set event_started_at = now() where id = ${id} and event_started_at is null`;
      publishParticipant(id, row ?? null);
      return { ok: true };
    });

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/teams", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const session = await loadSession(request.params.id);
      if (!session) return fail(reply, 404, "not-found");
      const body = isRecord(request.body) ? request.body : {};
      const teamId = typeof body.id === "string" && ID.test(body.id) ? body.id : null;
      if (session.play_mode !== "teams" || normalizeState(session.state).phase === "finished") return fail(reply, 403, "permission-denied");
      if (!teamId || !validName(body.name)) return fail(reply, 400, "invalid-argument");
      if (lobby.formationOf(session)) return lobby.createTeam(reply, who, session.id, teamId, body.name as string);
      // Одно устройство — одна команда; в сессии — не больше MAX_TEAMS команд (спам на большом экране).
      // Подсчёт и вставка — в одной транзакции под замком сессии: две вкладки или повтор после
      // обрыва не создадут вторую команду с тем же капитаном и не пробьют лимит.
      const teamName = body.name as string;
      const outcome = await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${`teams:${session.id}`}::text))`;
        // Ведущий как раз включил управляемое лобби — команда по старым правилам (без лимитов и проверки дублей) не создаётся.
        const [mode] = await tx<{ managed: boolean }[]>`select team_formation is not null and team_formation->>'mode' <> 'legacy' as managed from sessions where id = ${session.id}`;
        if (mode?.managed) return { error: 409 as const };
        const [counts] = await tx<{ mine: number; total: number }[]>`
          select count(*) filter (where captain_uid = ${who.uid} and id <> ${teamId})::int as mine, count(*)::int as total
          from participants where session_id = ${session.id} and kind = 'team'`;
        if ((counts?.mine ?? 0) > 0) return { error: 409 as const };
        if ((counts?.total ?? 0) >= MAX_TEAMS) return { error: 429 as const };
        const inserted = await tx<ParticipantRow[]>`
          insert into participants (session_id, id, name, kind, team_id, captain_uid)
          values (${session.id}, ${teamId}, ${teamName}, 'team', null, ${who.uid})
          on conflict (session_id, id) do nothing returning ${tx(PARTICIPANT_COLUMNS)}`;
        return { rows: inserted };
      });
      if ("error" in outcome) return outcome.error === 409 ? fail(reply, 409, "already-exists") : fail(reply, 429, "resource-exhausted");
      const rows = outcome.rows;
      if (rows[0]) publishParticipant(session.id, rows[0]);
      else {
        const existing = await loadParticipant(session.id, teamId);
        if (!existing || existing.captain_uid !== who.uid) return fail(reply, 409, "already-exists");
      }
      return { id: teamId };
    });

    api.post<{ Params: { id: string; pid: string }; Body: unknown }>("/api/sessions/:id/participants/:pid/rename", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const name = isRecord(request.body) ? request.body.name : null;
      if (!validName(name)) return fail(reply, 400, "invalid-argument");
      // Управляемое лобби: название команды — без дублей (ТЗ 6.1.10).
      if (lobby.formationOf(hosted.row) && (await loadParticipant(hosted.row.id, request.params.pid))?.kind === "team") {
        return lobby.renameByHost(reply, hosted.who, hosted.row.id, request.params.pid, name);
      }
      const [row] = await sql<ParticipantRow[]>`
        update participants set name = ${name} where session_id = ${hosted.row.id} and id = ${request.params.pid}
        returning ${sql(PARTICIPANT_COLUMNS)}`;
      if (!row) return fail(reply, 404, "not-found");
      publishParticipant(hosted.row.id, row);
      return { ok: true };
    });

    api.post<{ Params: { id: string; pid: string }; Body: unknown }>("/api/sessions/:id/participants/:pid/captain", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const uid = isRecord(request.body) ? request.body.uid : null;
      if (typeof uid !== "string" || !ID.test(uid)) return fail(reply, 400, "invalid-argument");
      // Управляемое лобби: новый капитан — член этой команды; автосмена (`auto`) перепроверяется под замком (ТЗ 6.5).
      if (lobby.formationOf(hosted.row)) {
        const auto = isRecord(request.body) && request.body.auto === true;
        return lobby.setCaptain(reply, hosted.row.id, request.params.pid, uid, auto);
      }
      const [row] = await sql<ParticipantRow[]>`
        update participants set captain_uid = ${uid} where session_id = ${hosted.row.id} and id = ${request.params.pid}
        returning ${sql(PARTICIPANT_COLUMNS)}`;
      if (!row) return fail(reply, 404, "not-found");
      publishParticipant(hosted.row.id, row);
      return { ok: true };
    });

    api.post<{ Params: { id: string; pid: string } }>("/api/sessions/:id/participants/:pid/touch", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const { id, pid } = request.params;
      if (pid !== who.uid) return fail(reply, 403, "permission-denied");
      const at = now();
      const [row] = await sql<ParticipantRow[]>`
        update participants set seen_at = ${new Date(at)} where session_id = ${id} and id = ${pid} and kind = 'player'
        returning ${sql(PARTICIPANT_COLUMNS)}`;
      if (!row) return fail(reply, 404, "not-found");
      // Пульту — не каждый сигнал (на 500 гостях это ~17 событий в секунду), а раз в ~минуту: его
      // копия seenAt не старше 75 с, «на связи» не мигает. Вернулся после обрыва — сразу.
      const key = `${id}:${pid}`;
      const last = touchPublished.get(key);
      if (last === undefined || at - last >= TOUCH_PUBLISH_MS || at < last) {
        if (touchPublished.size > 20_000) touchPublished.clear();
        touchPublished.set(key, at);
        publishParticipant(id, row);
      }
      return { ok: true };
    });

    // ---------------------------------------------------------------- вернуться за своего игрока

    // Кто из игроков сейчас не на связи: новый телефон может войти за себя прежнего (сел телефон,
    // открыл ссылку в другом браузере). Только имена — как на экране зала.
    api.get<{ Params: { id: string } }>("/api/sessions/:id/offline", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const session = await loadSession(request.params.id);
      if (!session || normalizeState(session.state).phase === "finished") return fail(reply, 404, "not-found");
      const rows = await sql<ParticipantRow[]>`select ${sql(PARTICIPANT_COLUMNS)} from participants where session_id = ${session.id}`;
      // Управляемое лобби: без названия команды — только имена (решение владельца 28 ноября 2026, ТЗ 13.1).
      const teams = lobby.formationOf(session) ? new Map<string, string>() : new Map(rows.filter((r) => r.kind === "team").map((r) => [r.id, r.name]));
      const at = now();
      return rows
        .filter((r) => r.kind === "player" && r.id !== who.uid && !isOnline(participantOf(r), at))
        .map((r) => ({ pid: r.id, name: r.name, team: r.team_id ? (teams.get(r.team_id) ?? null) : null }))
        .slice(0, 200);
    });

    // Войти за отключившегося игрока: этому телефону выдаётся устройство того игрока (очки, ответы,
    // капитанство — всё его), прежний телефон теряет доступ. Только за того, кто сейчас не на связи.
    api.post<{ Params: { id: string; pid: string } }>("/api/sessions/:id/participants/:pid/claim", { bodyLimit: 1024 }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      if (who.user) return fail(reply, 403, "permission-denied");
      const { id, pid } = request.params;
      const session = await loadSession(id);
      if (!session || normalizeState(session.state).phase === "finished") return fail(reply, 404, "not-found");
      if (!ID.test(pid) || pid === who.uid) return fail(reply, 400, "invalid-argument");
      const at = now();
      if (!claimsByDevice.take(who.uid, at) || !claimsBySession.take(id, at)) return fail(reply, 429, "resource-exhausted");
      // Устройство игрока общее для всех игр, поэтому забрать его можно, только если оно больше
      // нигде не играет (не перехватить чужого игрока в другой идущей игре), а этот телефон сам
      // не играет в другой идущей игре (иначе он потеряет там своё место).
      const busy = await sql<{ id: string }[]>`
        select p.id from participants p join sessions s on s.id = p.session_id
        where p.id in (${pid}, ${who.uid}) and p.kind = 'player' and s.id <> ${id}
          and s.phase in ('lobby', 'playing') and s.updated_at > now() - interval '6 hours'
        limit 1`;
      // Своя причина: гость видит «играет в другой игре», а не «игрок снова на связи» (паспорт общей части, Н-12).
      if (busy.length > 0) return reply.code(409).send({ error: "failed-precondition", reason: "other-game" });
      const token = randomBytes(32).toString("base64url");
      const outcome = await sql.begin(async (tx) => {
        // У этого телефона уже есть свой игрок в этой игре — путаницы не допускаем.
        const mine = await tx`select 1 from participants where session_id = ${id} and id = ${who.uid}`;
        if (mine.length > 0) return "already-exists" as const;
        const [target] = await tx<ParticipantRow[]>`
          select ${tx(PARTICIPANT_COLUMNS)} from participants where session_id = ${id} and id = ${pid} for update`;
        if (!target || target.kind !== "player") return "not-found" as const;
        // Два телефона одновременно: второй увидит свежий seen_at первого и получит отказ.
        if (isOnline(participantOf(target), now())) return "failed-precondition" as const;
        const moved = await tx`update devices set token_hash = ${tokenHash(token)}, last_seen_at = now() where id = ${pid} returning id`;
        if (moved.length === 0) return "not-found" as const;
        const [row] = await tx<ParticipantRow[]>`
          update participants set seen_at = ${new Date(now())} where session_id = ${id} and id = ${pid}
          returning ${tx(PARTICIPANT_COLUMNS)}`;
        return row ?? null;
      });
      if (outcome === "already-exists") return fail(reply, 409, "already-exists");
      if (outcome === "not-found") return fail(reply, 404, "not-found");
      if (outcome === "failed-precondition") return fail(reply, 409, "failed-precondition");
      publishParticipant(id, outcome);
      // Быстрый канал: прежний телефон этого игрока больше не он — его личный поток комнаты закрывается.
      hub.publish(`device:${id}`, { type: "moved", pid });
      // И всем комнатам сразу (кэш входа общий): прежний телефон не принимается и тогда, когда комната выгружена.
      hub.publish(DEVICES_CHANNEL, { type: "moved", pid });
      reply.header("Set-Cookie", deviceCookie(token));
      request.log.info({ live: "claim" }, "live");
      return { ok: true, uid: pid };
    });

    // ---------------------------------------------------------------- экран зала → пульт

    // Экран зала (любое вошедшее устройство с кодом) раз в 20 с сообщает о себе: на связи, звук
    // разрешён, не выключен. Только в памяти: после перезапуска экран сообщит снова.
    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/screen", { bodyLimit: 1024 }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const report = parseScreenReport(request.body);
      if (!report) return fail(reply, 400, "invalid-argument");
      const row = await loadSession(request.params.id);
      if (!row || normalizeState(row.state).phase === "finished") return fail(reply, 404, "not-found");
      const at = now();
      if (screens.size >= SCREENS_MAX) {
        for (const [key, value] of screens) if (at - value.seenAt > SCREEN_STALE_MS) screens.delete(key);
        if (screens.size >= SCREENS_MAX) screens.delete(screens.keys().next().value ?? "");
      }
      screens.set(row.id, { ...report, seenAt: at });
      // Экран зала видят гости, поэтому «Пульт не открыт» — только когда есть что терять: пульт молчит дольше минуты, а
      // вошедшие гости (команды) ждут, пока пульт внесёт их в таблицу (проверка 12 ноября 2026: заблокированный на
      // полминуты телефон не должен пугать зал).
      let quiet = false;
      if (pultQuiet(row.id, at, PULT_QUIET_HALL_MS)) {
        const kind = row.play_mode === "teams" ? "team" : "player";
        const known = Object.keys(normalizeBoard(row.leaderboard));
        const [waiting] = await sql<{ n: number }[]>`
          select count(*)::int as n from participants
          where session_id = ${row.id} and kind = ${kind} and not (id = any(${known}::text[]))`;
        quiet = (waiting?.n ?? 0) > 0;
      }
      return { ok: true, pultQuiet: quiet };
    });

    api.get<{ Params: { id: string } }>("/api/sessions/:id/screen", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      reply.header("cache-control", "no-store");
      const at = now();
      if (pults.size >= SCREENS_MAX && !pults.has(hosted.row.id)) {
        for (const [key, seen] of pults) if (at - seen > PULT_QUIET_MS) pults.delete(key);
        if (pults.size >= SCREENS_MAX) pults.delete(pults.keys().next().value ?? "");
      }
      pults.set(hosted.row.id, at);
      const screen = screens.get(hosted.row.id);
      return { screen: screen && now() - screen.seenAt <= SCREEN_STALE_MS ? screen : null };
    });

    // ---------------------------------------------------------------- «Помощь зала» по QR

    // Гость наводит камеру на QR экрана зала и голосует, не входя в игру (без участника и таблицы).
    // Голос — одно устройство на шаг, можно передумать. Только в памяти: голосование длится секунды.
    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/audience", { bodyLimit: 1024 }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const body = isRecord(request.body) ? request.body : {};
      const { step, vote } = body;
      if (typeof step !== "number" || !Number.isInteger(step) || step < 0 || typeof vote !== "number" || !Number.isInteger(vote) || vote < 0 || vote > 9) return fail(reply, 400, "invalid-argument");
      const row = await loadSession(request.params.id);
      if (!row) return fail(reply, 404, "not-found");
      if (!permissions.canAudienceVote(normalizeState(row.state), step, now())) return { result: "rejected" };
      let entry = audience.get(row.id);
      if (!entry || entry.step !== step) {
        if (!entry && audience.size >= AUDIENCE_SESSIONS_MAX) audience.delete(audience.keys().next().value ?? "");
        entry = { step, votes: new Map() };
        audience.set(row.id, entry);
      }
      if (!entry.votes.has(who.uid) && entry.votes.size >= AUDIENCE_VOTES_MAX) return fail(reply, 429, "resource-exhausted");
      entry.votes.set(who.uid, vote);
      return { result: "ok" };
    });

    // Пульт раз в пару секунд забирает счёт голосов и сам пишет проценты на экран зала.
    api.get<{ Params: { id: string } }>("/api/sessions/:id/audience", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      reply.header("cache-control", "no-store");
      const entry = audience.get(hosted.row.id);
      const counts: number[] = [];
      for (const v of entry?.votes.values() ?? []) counts[v] = (counts[v] ?? 0) + 1;
      return { step: entry?.step ?? null, counts: Array.from({ length: Math.max(4, counts.length) }, (_, i) => counts[i] ?? 0) };
    });

    api.delete<{ Params: { id: string; pid: string } }>("/api/sessions/:id/participants/:pid", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      if (lobby.formationOf(hosted.row)) return lobby.remove(reply, hosted.row.id, request.params.pid);
      await sql`delete from participants where session_id = ${hosted.row.id} and id = ${request.params.pid}`;
      publishParticipant(hosted.row.id, null, request.params.pid);
      return { ok: true };
    });

    // ---------------------------------------------------------------- физические кнопки

    api.get<{ Params: { id: string } }>("/api/sessions/:id/hardware-bindings", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const rows = await sql<HardwareBindingRow[]>`
        select ${sql(HARDWARE_COLUMNS)} from hardware_bindings where session_id = ${hosted.row.id} order by created_at, id`;
      return rows.map(hardwareBindingOf);
    });

    api.put<{ Params: { id: string; bindingId: string }; Body: unknown }>("/api/sessions/:id/hardware-bindings/:bindingId", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      if (normalizeState(hosted.row.state).phase === "finished") return fail(reply, 409, "failed-precondition");
      const body = isRecord(request.body) ? request.body : {};
      const { source, hardwareId, participantId } = body;
      const alias = typeof body.alias === "string" ? body.alias.trim().slice(0, 40) : "";
      if (
        !ID.test(request.params.bindingId) ||
        (source !== "bluetooth" && source !== "usb") ||
        typeof hardwareId !== "string" ||
        !ID.test(hardwareId) ||
        typeof participantId !== "string" ||
        !ID.test(participantId) ||
        !alias
      ) return fail(reply, 400, "invalid-argument");
      const participant = await loadParticipant(hosted.row.id, participantId);
      if (!participant) return { result: "rejected" };
      const row = await sql.begin(async (tx) => {
        // Замена кнопки участника и перенос кнопки другому участнику — одна транзакция.
        await tx`
          delete from hardware_bindings
          where session_id = ${hosted.row.id} and participant_id = ${participantId} and id <> ${request.params.bindingId}`;
        await tx`
          delete from hardware_bindings
          where session_id = ${hosted.row.id} and source = ${source} and hardware_id = ${hardwareId} and id <> ${request.params.bindingId}`;
        const [saved] = await tx<HardwareBindingRow[]>`
          insert into hardware_bindings (id, session_id, participant_id, source, hardware_id, alias, updated_at)
          values (${request.params.bindingId}, ${hosted.row.id}, ${participantId}, ${source}, ${hardwareId}, ${alias}, now())
          on conflict (id) do update set participant_id = excluded.participant_id, source = excluded.source,
            hardware_id = excluded.hardware_id, alias = excluded.alias, updated_at = now()
          returning ${tx(HARDWARE_COLUMNS)}`;
        return saved;
      });
      return hardwareBindingOf(row);
    });

    api.delete<{ Params: { id: string; bindingId: string } }>("/api/sessions/:id/hardware-bindings/:bindingId", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      await sql`delete from hardware_bindings where session_id = ${hosted.row.id} and id = ${request.params.bindingId}`;
      return { ok: true };
    });

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/hardware-buzz", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const body = isRecord(request.body) ? request.body : {};
      const { bindingId, eventId } = body;
      if (typeof bindingId !== "string" || !ID.test(bindingId) || typeof eventId !== "string" || !ID.test(eventId)) {
        return fail(reply, 400, "invalid-argument");
      }
      const time = now();
      type BuzzOutcome = { status: "rejected" | "duplicate" } | { status: "sent"; answer: AnswerRow };
      let outcome: BuzzOutcome;
      try {
        outcome = await sql.begin<BuzzOutcome>(async (tx) => {
          const [fresh] = await tx<{ state: unknown; mechanic: string | null; game_snapshot: unknown; play_mode: string; team_formation: unknown }[]>`
            select state, mechanic, game_snapshot, play_mode, team_formation from sessions where id = ${hosted.row.id} for share`;
          if (!fresh) return { status: "rejected" };
          const [binding] = await tx<(HardwareBindingRow & { captain_uid: string })[]>`
            select ${tx(HARDWARE_COLUMNS.map((column) => `b.${column}`))}, p.captain_uid
            from hardware_bindings b
            join participants p on p.session_id = b.session_id and p.id = b.participant_id
            where b.session_id = ${hosted.row.id} and b.id = ${bindingId}`;
          if (!binding) return { status: "rejected" };
          const state = normalizeState(fresh.state);
          if (!permissions.canSubmitAnswer(state, state.step, now())) return { status: "rejected" };
          if (!canHardwareBuzz(fresh.mechanic, fresh.game_snapshot, state, binding.participant_id)) return { status: "rejected" };
          const [previous] = await tx<{ hardware_binding_id: string | null }[]>`
            select hardware_binding_id from answers where session_id = ${hosted.row.id} and hardware_event_id = ${eventId}`;
          if (previous) return { status: previous.hardware_binding_id === binding.id ? "duplicate" : "rejected" };
          const step = state.step;
          const staleBefore = new Date(state.startedAt ?? 0);
          const [answer] = await tx<AnswerRow[]>`
            insert into answers (session_id, step, pid, uid, value, submitted_at, source, hardware_event_id, hardware_binding_id, buzz_author)
            values (${hosted.row.id}, ${step}, ${binding.participant_id}, ${binding.captain_uid}, ${tx.json({ buzz: true })},
              ${new Date(time)}, ${binding.source}, ${eventId}, ${binding.id}, ${lobby.formationOf(fresh) ? binding.alias : null})
            on conflict (session_id, step, pid) do update set uid = excluded.uid, value = excluded.value,
              submitted_at = excluded.submitted_at, source = excluded.source,
              hardware_event_id = excluded.hardware_event_id, hardware_binding_id = excluded.hardware_binding_id, buzz_author = excluded.buzz_author
            where answers.submitted_at < ${staleBefore}
              or (${fresh.mechanic === "roulette"} and answers.value ? 'rouletteRisk')
            returning step, pid, uid, value, submitted_at, source, buzz_author`;
          return answer ? { status: "sent", answer } : { status: "rejected" };
        });
      } catch (error) {
        // Два одинаковых eventId могли встретиться на уникальном индексе одновременно.
        if (isRecord(error) && error.code === "23505") return { result: "duplicate" };
        throw error;
      }
      if (outcome.status === "sent") {
        hub.publish(`answers:${hosted.row.id}`, { type: "answer", answer: answerOf(outcome.answer) });
        return { result: "sent" };
      }
      return { result: outcome.status };
    });

    // Состав и шаг проверяются в одной транзакции. В потоке только сигнал перечитать данные,
    // поэтому бывший капитан не получает новых подсказок даже со старым открытым соединением.
    function suggestionContext(row: SessionRow, step: number, teamId: string) {
      const state = normalizeState(row.state);
      if (!lobby.formationOf(row) || !permissions.canSubmitAnswer(state, step, now())) return null;
      const rule = suggestionRule({ mechanic: row.mechanic, gameSnapshot: row.game_snapshot, state }, teamId);
      return rule ? { state, rule, since: new Date(state.startedAt ?? 0) } : null;
    }

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/suggestions", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const { id } = request.params;
      const body = isRecord(request.body) ? request.body : {};
      const step = body.step;
      if (!ID.test(id) || typeof step !== "number" || !Number.isInteger(step)) return fail(reply, 400, "invalid-argument");
      const accepted = await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${`teams:${id}`}::text))`;
        const [session] = await tx<SessionRow[]>`select ${tx(SESSION_COLUMNS)} from sessions where id = ${id} for share`;
        if (!session || !lobby.formationOf(session)) return null;
        const [member] = await tx<{ team_id: string; captain_uid: string }[]>`
          select p.team_id, t.captain_uid from participants p
          join participants t on t.session_id = p.session_id and t.id = p.team_id and t.kind = 'team'
          where p.session_id = ${id} and p.id = ${who.uid} and p.kind = 'player'`;
        if (!member || member.captain_uid === who.uid) return null;
        const context = suggestionContext(session, step, member.team_id);
        if (!context || (body.startedAt !== undefined && body.startedAt !== context.state.startedAt)) return null;
        const value = suggestionValue(context.rule, body.value);
        if (value === null) return null;
        await tx`
          insert into team_suggestions (session_id, step, team_id, player_id, value, submitted_at)
          values (${id}, ${step}, ${member.team_id}, ${who.uid}, ${tx.json(value as never)}, ${new Date(now())})
          on conflict (session_id, step, player_id) do update set
            team_id = excluded.team_id, value = excluded.value, submitted_at = excluded.submitted_at`;
        return member.team_id;
      });
      if (!accepted) return fail(reply, 403, "permission-denied");
      hub.publish(`suggestions:${id}`, { step, teamId: accepted });
      return { ok: true };
    });

    api.get<{ Params: { id: string; step: string } }>("/api/sessions/:id/suggestions/:step/me", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const { id, step: rawStep } = request.params;
      const step = Number(rawStep);
      if (!ID.test(id) || !Number.isInteger(step)) return fail(reply, 400, "invalid-argument");
      const value = await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${`teams:${id}`}::text))`;
        const [session] = await tx<SessionRow[]>`select ${tx(SESSION_COLUMNS)} from sessions where id = ${id} for share`;
        if (!session) return null;
        const [member] = await tx<{ team_id: string; captain_uid: string }[]>`
          select p.team_id, t.captain_uid from participants p
          join participants t on t.session_id = p.session_id and t.id = p.team_id and t.kind = 'team'
          where p.session_id = ${id} and p.id = ${who.uid} and p.kind = 'player'`;
        if (!member || member.captain_uid === who.uid) return null;
        const context = suggestionContext(session, step, member.team_id);
        if (!context) return null;
        const [own] = await tx<{ value: unknown }[]>`
          select value from team_suggestions where session_id = ${id} and step = ${step}
            and player_id = ${who.uid} and team_id = ${member.team_id} and submitted_at >= ${context.since}`;
        return own ? suggestionValue(context.rule, own.value) : null;
      });
      return { value };
    });

    async function readTeamSuggestions(id: string, teamId: string, step: number, uid: string) {
      if (!ID.test(id) || !ID.test(teamId) || !Number.isInteger(step)) return null;
      return sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${`teams:${id}`}::text))`;
        const [session] = await tx<SessionRow[]>`select ${tx(SESSION_COLUMNS)} from sessions where id = ${id} for share`;
        if (!session) return null;
        const context = suggestionContext(session, step, teamId);
        if (!context) return null;
        const [team] = await tx<{ captain_uid: string }[]>`
          select captain_uid from participants where session_id = ${id} and id = ${teamId} and kind = 'team'`;
        if (!team) return null;
        const members = await tx<{ id: string; value: unknown }[]>`
          select p.id, s.value from participants p
          left join team_suggestions s on s.session_id = p.session_id and s.player_id = p.id
            and s.step = ${step} and s.team_id = p.team_id and s.submitted_at >= ${context.since}
          where p.session_id = ${id} and p.team_id = ${teamId} and p.kind = 'player' order by p.joined_at, p.id`;
        if (uid !== session.host_id && (uid !== team.captain_uid || !members.some((member) => member.id === uid))) return null;
        const eligible = members.filter((member) => member.id !== team.captain_uid);
        return aggregateSuggestions(context.rule, eligible.filter((member) => member.value != null).map((member) => member.value), eligible.length);
      });
    }

    api.get<{ Params: { id: string; teamId: string; step: string } }>("/api/sessions/:id/teams/:teamId/suggestions/:step", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const { id, teamId, step } = request.params;
      const result = await readTeamSuggestions(id, teamId, Number(step), who.uid);
      return result ?? fail(reply, 403, "permission-denied");
    });

    api.get<{ Params: { id: string; step: string } }>("/api/sessions/:id/suggestions/:step", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const step = Number(request.params.step);
      if (!Number.isInteger(step) || !lobby.formationOf(hosted.row)) return { count: 0, total: 0, options: [] };
      const { row } = hosted;
      const candidates = await sql<{ team_id: string; value: unknown }[]>`
        select t.id as team_id, s.value from participants p
        join participants t on t.session_id = p.session_id and t.id = p.team_id and t.kind = 'team' and t.captain_uid <> p.id
        left join team_suggestions s on s.session_id = p.session_id and s.player_id = p.id
          and s.step = ${step} and s.team_id = p.team_id and s.submitted_at >= ${new Date(normalizeState(row.state).startedAt ?? 0)}
        where p.session_id = ${row.id} and p.kind = 'player'`;
      const rules = new Map<string, ReturnType<typeof suggestionContext>>();
      const eligible = candidates.flatMap((candidate) => {
        if (!rules.has(candidate.team_id)) rules.set(candidate.team_id, suggestionContext(row, step, candidate.team_id));
        const context = rules.get(candidate.team_id);
        return context ? [candidate.value !== null && suggestionValue(context.rule, candidate.value) !== null] : [];
      });
      return { count: eligible.filter(Boolean).length, total: eligible.length, options: [] };
    });

    api.get<{ Params: { id: string; step: string } }>("/api/stream/suggestions/:id/:step", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const step = Number(request.params.step);
      if (!Number.isInteger(step)) return fail(reply, 400, "invalid-argument");
      return stream(request, reply, `suggestions:${hosted.row.id}`, (event) => (event as { step: number }).step === step,
        async () => ({ type: "changed" }), () => ({ type: "changed" }));
    });

    api.get<{ Params: { id: string; teamId: string; step: string } }>("/api/stream/suggestions/:id/:teamId/:step", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const { id, teamId, step } = request.params;
      const stepNumber = Number(step);
      if (!(await readTeamSuggestions(id, teamId, stepNumber, who.uid))) return fail(reply, 403, "permission-denied");
      return stream(request, reply, `suggestions:${id}`, (event) => {
        const { step, teamId: changedTeam } = event as { step: number; teamId?: string };
        return step === stepNumber && (!changedTeam || changedTeam === teamId);
      }, async () => ({ type: "changed" }), () => ({ type: "changed" }));
    });

    // ---------------------------------------------------------------- ответы

    api.post<{ Params: { id: string }; Body: unknown }>("/api/sessions/:id/answers", { bodyLimit: SMALL_BODY }, async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const body = isRecord(request.body) ? request.body : {};
      const step = body.step;
      const pid = body.pid;
      if (!Number.isInteger(step) || typeof pid !== "string" || !ID.test(pid)) return fail(reply, 400, "invalid-argument");
      const session = await loadSession(request.params.id);
      if (!session) return fail(reply, 404, "not-found");
      // Только на текущий открытый вопрос и пока не вышло время — по часам сервера.
      const time = now();
      if (!permissions.canSubmitAnswer(normalizeState(session.state), step as number, time)) return { result: "rejected" };
      const value = sql.json((body.value ?? null) as never);
      // Проверка шага и запись — под блокировкой строки сессии (for share): пока пульт пишет
      // «Показать ответ» (for update), ответ ждёт и потом видит уже закрытый вопрос — принятых,
      // но не посчитанных ответов не бывает.
      const row = await sql.begin(async (tx) => {
        if (lobby.formationOf(session)) await tx`select pg_advisory_xact_lock(hashtext(${`teams:${session.id}`}::text))`;
        const [fresh] = await tx<SessionRow[]>`
          select ${tx(SESSION_COLUMNS)} from sessions where id = ${session.id} for share`;
        if (!fresh) return undefined;
        const state = normalizeState(fresh.state);
        if (!permissions.canSubmitAnswer(state, step as number, now())) return undefined;
        const participants = await tx<Pick<ParticipantRow, "id" | "kind" | "team_id" | "captain_uid" | "name">[]>`
          select id, kind, team_id, captain_uid, name from participants
          where session_id = ${session.id} and id in (${pid}, ${who.uid}) order by id for share`;
        const recipient = participants.find((p) => p.id === pid);
        if (!recipient) return undefined;
        const managedTeam = recipient.kind === "team" && lobby.formationOf(fresh) !== null;
        const race = managedTeam && canTeamMemberBuzz(fresh.mechanic, fresh.game_snapshot, state, pid);
        const author = participants.find((p) => p.id === who.uid && p.kind === "player" && p.team_id === pid);
        if (managedTeam && !author) return undefined;
        const buzz = isRecord(body.value) && body.value.buzz === true && Object.keys(body.value).length === 1;
        const teamLotto = managedTeam && fresh.mechanic === "lotto";
        if (race && !buzz) return undefined;
        if (!race && recipient.captain_uid !== who.uid) {
          if (!teamLotto || !validMemberClaim(parseLotto(snapshotContent(fresh.game_snapshot)), pid, state, fresh.screen_mode, now(), body.value)) return undefined;
        }
        if (fresh.mechanic === "freeze" && !acceptsFreeze(state, pid, body.value, now())) return undefined;
        if (fresh.mechanic === "memory" && !acceptsMemory(state, pid, body.value, now())) return undefined;
        if (fresh.mechanic === "roulette") {
          const roulette = parseRouletteResult(state.result);
          const content = parseRoulette(snapshotContent(fresh.game_snapshot));
          const personal = recipient.kind === "player";
          const team = personal ? recipient.team_id : pid;
          if (!team) return undefined;
          if (roulette.mode === "themes") {
            if (personal || !parseThemesAnswer(body.value, content)) return undefined;
          } else if (roulette.mode === "spin") {
            if (personal || team !== roulette.turn?.team || !isRecord(body.value) || body.value.spin !== true ||
              ("themeId" in body.value && !themeOptions(roulette).includes(spinThemeOf(body.value) ?? ""))) return undefined;
          } else if (roulette.mode === "task" && roulette.choosingRisk) {
            if (personal || team !== roulette.turn?.team || riskOf(body.value) === null) return undefined;
          } else {
            const task = currentTask(content, roulette);
            const teams = activeTeams(roulette.order, normalizeBoard(fresh.leaderboard));
            if (roulette.mode !== "task" || !task || !acceptsTaskAnswer(task, roulette, teams, team, personal, body.value)) return undefined;
          }
        }
        const buzzAuthor = race && author ? `Нажал(а) ${author.name}` : null;
        // Шаг, где ответ можно менять (ночь «Мафии»: семья договаривается) — ведущий отметил `result.changeable`.
        if (!race && !teamLotto && answersChangeable(fresh.state)) {
          const [r] = await tx<AnswerRow[]>`
            insert into answers (session_id, step, pid, uid, value, submitted_at, buzz_author)
            values (${session.id}, ${step as number}, ${pid}, ${who.uid}, ${value}, ${new Date(time)}, ${buzzAuthor})
            -- Перезаписать может только текущий капитан участника (проверено выше): сменился капитан команды —
            -- новый капитан продолжает ход команды.
            on conflict (session_id, step, pid) do update set value = excluded.value, submitted_at = excluded.submitted_at, uid = excluded.uid, source = excluded.source,
              hardware_event_id = null, hardware_binding_id = null, buzz_author = excluded.buzz_author
            returning step, pid, uid, value, submitted_at, source, buzz_author`;
          return r;
        }
        // Ответ, оставшийся с прошлого показа этого же вопроса («Назад» и снова «Показать вопрос»,
        // а удаление ответов не дошло), старше нового старта: его заменяет новый, иначе он
        // заблокировал бы ответ и дал бы максимум очков за «скорость».
        const staleBefore = new Date(state.startedAt ?? 0);
        const [r] = await tx<AnswerRow[]>`
          insert into answers (session_id, step, pid, uid, value, submitted_at, buzz_author)
          values (${session.id}, ${step as number}, ${pid}, ${who.uid}, ${value}, ${new Date(time)}, ${buzzAuthor})
          on conflict (session_id, step, pid) do update set uid = excluded.uid, value = excluded.value, submitted_at = excluded.submitted_at,
            source = excluded.source, hardware_event_id = null, hardware_binding_id = null, buzz_author = excluded.buzz_author
            where answers.submitted_at < ${staleBefore}
              or (${fresh.mechanic === "roulette" && riskOf(body.value) === null} and answers.value ? 'rouletteRisk')
          returning step, pid, uid, value, submitted_at, source, buzz_author`;
        return r;
      });
      // Повторное нажатие ничего не меняет (кроме шагов, где ответ можно менять).
      if (!row) return { result: "rejected" };
      hub.publish(`answers:${session.id}`, { type: "answer", answer: answerOf(row) });
      return { result: "sent" };
    });

    api.get<{ Params: { id: string; step: string } }>("/api/sessions/:id/answers/:step", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const rows = await sql<AnswerRow[]>`
        select step, pid, uid, value, submitted_at, source, buzz_author from answers where session_id = ${hosted.row.id} and step = ${Number(request.params.step) || 0}`;
      return rows.map(answerOf);
    });

    api.get<{ Params: { id: string; step: string; pid: string } }>("/api/sessions/:id/answers/:step/:pid", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const session = await loadSession(request.params.id);
      if (!session) return fail(reply, 404, "not-found");
      const rows = await sql<AnswerRow[]>`
        select step, pid, uid, value, submitted_at, source, buzz_author from answers
        where session_id = ${session.id} and step = ${Number(request.params.step) || 0} and pid = ${request.params.pid}`;
      const row = rows[0];
      if (!row) return fail(reply, 404, "not-found");
      // Ответы видит пульт; телефон — свой ответ или ответ своей команды.
      const mine = await loadParticipant(session.id, who.uid);
      if (session.mechanic === "roulette" && isRecord(row.value) && typeof row.value.vote === "string" &&
        session.host_id !== who.uid && row.uid !== who.uid) return fail(reply, 404, "not-found");
      const allowed = permissions.canReadAnswer(who.uid, { hostId: session.host_id }, { uid: row.uid, pid: row.pid }, mine ? { teamId: mine.team_id } : null);
      return allowed ? answerOf(row) : fail(reply, 404, "not-found");
    });

    api.delete<{ Params: { id: string; step: string } }>("/api/sessions/:id/answers/:step", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const step = Number(request.params.step) || 0;
      await sql.begin(async (tx) => {
        await tx`select id from sessions where id = ${hosted.row.id} for update`;
        await tx`delete from answers where session_id = ${hosted.row.id} and step = ${step}`;
        await tx`delete from team_suggestions where session_id = ${hosted.row.id} and step = ${step}`;
      });
      hub.publish(`suggestions:${hosted.row.id}`, { step });
      hub.publish(`answers:${hosted.row.id}`, { type: "clear", step });
      return { ok: true };
    });

    // ---------------------------------------------------------------- итоги

    api.get<{ Params: { id: string } }>("/api/results/:id", async (request, reply) => {
      // Итоги по ссылке открываются без входа: в них только названия и очки.
      if (!ID.test(request.params.id)) return fail(reply, 404, "not-found");
      const rows = await sql<ResultRow[]>`select * from results where id = ${request.params.id}`;
      return rows[0] ? resultOf(rows[0]) : fail(reply, 404, "not-found");
    });

    api.get<{ Querystring: { host?: string } }>("/api/results", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const host = request.query.host ?? "";
      if (!permissions.canListResults(actor(who), host)) return fail(reply, 403, "permission-denied");
      const rows = await sql<ResultRow[]>`select * from results where host_id = ${host} order by played_at desc nulls last limit 200`;
      return rows.map(resultOf);
    });

    // ---------------------------------------------------------------- потоки

    /**
     * Поток событий: подписка раньше снимка (ничего не теряется), снимок, дальше изменения.
     * «Я жив» — событие `ping` раз в keepAliveMs: прокси и мобильные сети не рвут тихое соединение,
     * а браузер по нему видит, что поток жив.
     */
    async function stream(_request: FastifyRequest, reply: FastifyReply, channel: string, filter: (event: object) => boolean, snapshot: () => Promise<object>, transform: (event: object) => object = (event) => event) {
      // Приложение останавливается (вход проверяли, пока шла остановка): поток не открываем — браузер повторит.
      if (!openStreams.admit()) {
        reply.code(503).send({ error: "unavailable" });
        return;
      }
      // Продление входа (Set-Cookie от проверки сеанса) — иначе после hijack оно не дойдёт до браузера.
      const cookie = reply.getHeader("set-cookie");
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
        ...(cookie !== undefined ? { "Set-Cookie": cookie as string | string[] } : {}),
      });
      // Ошибка записи (телефон ушёл) — не исключение процесса: поток просто закроется.
      res.on("error", () => undefined);
      const gone = () => res.destroyed || res.writableEnded;
      const send = (event: object) => {
        if (gone()) return;
        if (res.writableLength > STREAM_BACKLOG_BYTES) {
          res.destroy();
          return;
        }
        res.write(sseFrame(transform(event)));
      };
      let ready = false;
      const queued: object[] = [];
      const unsubscribe = hub.subscribe(channel, (event) => {
        if (!filter(event)) return;
        if (ready) send(event);
        else queued.push(event);
      });
      const ping = setInterval(() => {
        // Именованное событие, а не комментарий: браузер его видит и понимает, что связь жива
        // (комментарий EventSource молча пропускает — «повисший» поток не заметить). `data:1` без
        // пробела — сценарии нагрузки читают только строки «data: {…}».
        if (!gone()) res.write("event: ping\ndata:1\n\n");
      }, keepAliveMs);
      const close = () => {
        clearInterval(ping);
        unsubscribe();
        openStreams.delete(res);
      };
      openStreams.add(res, close);
      // Закрытие ответа надёжнее закрытия запроса; телефон мог уйти, пока мы проверяли вход.
      res.on("close", close);
      if (res.destroyed) {
        close();
        return;
      }
      try {
        send(await snapshot());
        ready = true;
        for (const event of queued) send(event);
      } catch {
        close();
        if (!gone()) res.end();
      }
    }

    api.get<{ Params: { id: string } }>("/api/stream/session/:id", async (request, reply) => {
      const who = await requireIdentity(request, reply);
      if (!who) return reply;
      const row = await loadSession(request.params.id);
      if (!row) return fail(reply, 404, "not-found");
      const own = viewer(who, row.host_id);
      return stream(request, reply, `session:${row.id}`, () => true, async () => {
        const fresh = await loadSession(row.id);
        // Полный снимок существует только внутри сервера; transform выдаёт каждому свою часть.
        return { type: "snapshot", session: fresh ? sessionOf(fresh, { uid: row.host_id, full: true }) : null };
      }, (event) => survivalEventFor(event, own.uid, own.full));
    });

    api.get<{ Params: { id: string } }>("/api/stream/participants/:id", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      return stream(request, reply, `participants:${hosted.row.id}`, () => true, async () => {
        const rows = await sql<ParticipantRow[]>`select ${sql(PARTICIPANT_COLUMNS)} from participants where session_id = ${hosted.row.id}`;
        return { type: "snapshot", participants: rows.map(participantOf) };
      });
    });

    api.get<{ Params: { id: string; step: string } }>("/api/stream/answers/:id/:step", async (request, reply) => {
      const hosted = await hostedSession(request, reply);
      if (!hosted) return reply;
      const step = Number(request.params.step) || 0;
      const onStep = (event: object) => {
        const e = event as { type?: string; step?: number; answer?: { step: number } };
        return e.type === "clear" ? e.step === step : e.answer?.step === step;
      };
      return stream(request, reply, `answers:${hosted.row.id}`, onStep, async () => {
        const rows = await sql<AnswerRow[]>`
          select step, pid, uid, value, submitted_at, source, buzz_author from answers where session_id = ${hosted.row.id} and step = ${step}`;
        return { type: "snapshot", answers: rows.map(answerOf) };
      });
    });
  });

  return hub;
}
