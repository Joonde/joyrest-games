// Ход «Рулетки судьбы» — чистые функции (паспорт LOGIC.md, п. 2, 3.1, 4, 8). Этап 1: шаг 0 «выбор тем», очередь,
// «К колесу» и «Назад» к выбору тем. Вращение, задание, итог, пауза и «Назад» хода — следующие этапы.
//
// Шаги платформы (Р-1): шаг 0 — выбор тем; каждый ход команды — два шага (вращение и задание).
import { parseBuzz, type BuzzState } from "../../core/buzz";
import { leaderboardAdditions, scoringParticipants } from "../../core/leaderboard";
import { answersMark, resultKey } from "../../core/session";
import type { Answer, Participant, Session, SessionChange } from "../../data/types";
import type { ScoreDelta, Step } from "../types";
import { catalogThemes, LIMITS, MAX_TEAMS, MIN_TEAMS, RARITIES, type Rarity, type RouletteContent } from "./content";
import { parseEffects, type TeamEffect } from "./bonuses";
import type { Fallback } from "./spin";

export type RouletteMode = "themes" | "spin" | "spinning" | "task" | "judged";

/**
 * Выбор тем команды: ответ капитана или выбор ведущего (Р-6). Пустой список — команда не готова (капитан нажал
 * «Изменить» или ведущий снял выбор): запись с отметкой at, чтобы старый ответ не вернул готовность.
 */
export interface ThemeChoice {
  themes: string[];
  by: "captain" | "host";
  /** Капитан: время его ответа (сервер). Ведущий: время последнего ответа капитана, который пульт видел, — более поздний ответ капитана заменяет выбор ведущего. */
  at: number;
}

export interface TurnInfo {
  /** Номер хода с начала игры (с 1). */
  n: number;
  /** Круг (с 1). */
  round: number;
  team: string;
  /** Дополнительное вращение (extraSpin). */
  extra: boolean;
}

/** Результат вращения — только id (п. 8). Конец анимации = startedAt + durationMs (Р-14). */
export interface SpinRecord {
  id: string;
  themeId: string;
  taskId: string;
  rarity: Rarity;
  angle: number;
  durationMs: number;
  curve: number;
  buttonLabel?: string;
  /** Серверное время, до которого экран показывает заставку готового задания. */
  introUntil?: number;
  /** Задание уже меняли в этом ходу (Р-18). */
  replaced: boolean;
}

export interface LogEntry {
  turn: number;
  team: string;
  kind: "spin" | "replace" | Fallback;
  themeId: string;
  taskId: string | null;
}

export interface RouletteResult {
  mode: RouletteMode;
  /** Шаг выбора тем: ответ можно менять (О-14). */
  changeable: boolean;
  choices: Record<string, ThemeChoice>;
  /** Темы, добавленные ведущим в колесо, когда выбранных меньше трёх (Р-7). */
  added: string[];
  /** Шаг выбора тем: очередь, как её видит пульт (первые 8 команд), — для экрана и телефонов. */
  queue: string[];
  sectors: string[];
  order: string[];
  /** Показанные задания по темам — «Назад» их не откатывает (Р-40). */
  played: Record<string, string[]>;
  log: LogEntry[];
  turn: TurnInfo | null;
  spin: SpinRecord | null;
  effects: TeamEffect[];
  choosingRisk?: boolean;
  risk?: boolean | null;
  /** Редкость прошлого задания каждой команды (Р-17 п. 4). */
  lastRarity: Record<string, Rarity>;
  pause?: { at: number; leftMs: number } | null;
  pauses?: Array<{ from: number; to: number }>;
  choosingOpponent?: boolean;
  opponent?: string | null;
  lastOpponents?: Record<string, string>;
  battleTally?: Record<string, number> | null;
  buzz?: BuzzState | null;
  judged?: { decision: "accepted" | "rejected" | "skipped" | "removed"; earned: number; extra: boolean;
    scores?: Record<string, number>; votes?: Record<string, number>; usedEffects?: number[] } | null;
  /** Снимок для «Назад» без постоянных частей (Р-41). */
  before: Record<string, unknown> | null;
}

/** Постоянные части итогов: их нет в снимке «Назад», возврат их не трогает (Р-41). */
export const PERMANENT_KEYS = ["choices", "added", "sectors", "order", "played", "log"] as const;

export const LOG_LIMIT = 20;

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ids = (v: unknown, max: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, max) : []);
const num = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const rarityOf = (v: unknown): Rarity | null => (typeof v === "string" && (RARITIES as readonly string[]).includes(v) ? (v as Rarity) : null);

function parseChoices(raw: unknown): Record<string, ThemeChoice> {
  const out: Record<string, ThemeChoice> = {};
  for (const [pid, value] of Object.entries(rec(raw))) {
    if (!ID.test(pid)) continue;
    const c = rec(value);
    const themes = ids(c.themes, 2);
    out[pid] = { themes, by: c.by === "host" ? "host" : "captain", at: num(c.at, 0) };
  }
  return out;
}

function parsePlayed(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [theme, list] of Object.entries(rec(raw))) if (ID.test(theme)) out[theme] = ids(list, LIMITS.tasks);
  return out;
}

function parseTurn(raw: unknown): TurnInfo | null {
  const t = rec(raw);
  if (typeof t.team !== "string" || !ID.test(t.team)) return null;
  return { n: Math.max(1, Math.floor(num(t.n, 1))), round: Math.max(1, Math.floor(num(t.round, 1))), team: t.team, extra: t.extra === true };
}

function parseSpin(raw: unknown): SpinRecord | null {
  const s = rec(raw);
  const rarity = rarityOf(s.rarity);
  if (typeof s.id !== "string" || typeof s.themeId !== "string" || typeof s.taskId !== "string" || !rarity) return null;
  return {
    id: s.id.slice(0, 64),
    themeId: s.themeId,
    taskId: s.taskId,
    rarity,
    angle: num(s.angle, 0),
    durationMs: Math.max(0, num(s.durationMs, 0)),
    curve: num(s.curve, 3),
    ...(typeof s.buttonLabel === "string" ? { buttonLabel: s.buttonLabel.slice(0, 40) } : {}),
    ...(typeof s.introUntil === "number" && Number.isFinite(s.introUntil) ? { introUntil: s.introUntil } : {}),
    replaced: s.replaced === true,
  };
}

const LOG_KINDS = new Set(["spin", "replace", "deckReset", "extraSpinFallback", "legendaryFallback", "rarityFallback"]);

function parseLog(raw: unknown): LogEntry[] {
  return (Array.isArray(raw) ? raw : [])
    .flatMap((x): LogEntry[] => {
      const e = rec(x);
      if (typeof e.kind !== "string" || !LOG_KINDS.has(e.kind) || typeof e.team !== "string" || typeof e.themeId !== "string") return [];
      return [{ turn: Math.floor(num(e.turn, 0)), team: e.team, kind: e.kind as LogEntry["kind"], themeId: e.themeId, taskId: typeof e.taskId === "string" ? e.taskId : null }];
    })
    .slice(-LOG_LIMIT);
}

export function parseRouletteResult(raw: unknown): RouletteResult {
  const d = rec(raw);
  const mode: RouletteMode = d.mode === "spin" || d.mode === "spinning" || d.mode === "task" || d.mode === "judged" ? d.mode : "themes";
  const lastRarity: Record<string, Rarity> = {};
  for (const [pid, v] of Object.entries(rec(d.lastRarity))) {
    const r = rarityOf(v);
    if (r && ID.test(pid)) lastRarity[pid] = r;
  }
  const before = rec(d.before);
  const paused = rec(d.pause);
  const judged = rec(d.judged);
  const decision = judged.decision;
  const teamValues = (value: unknown) => Object.entries(rec(value)).filter(([id]) => ID.test(id)).slice(0, MAX_TEAMS);
  const numbers = (value: unknown): Record<string, number> => Object.fromEntries(
    teamValues(value).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])),
  );
  return {
    mode,
    changeable: d.changeable === true,
    choices: parseChoices(d.choices),
    added: ids(d.added, LIMITS.maxThemes),
    queue: ids(d.queue, 100),
    sectors: ids(d.sectors, LIMITS.maxThemes),
    order: ids(d.order, MAX_TEAMS),
    played: parsePlayed(d.played),
    log: parseLog(d.log),
    turn: parseTurn(d.turn),
    spin: parseSpin(d.spin),
    effects: parseEffects(d.effects),
    choosingRisk: d.choosingRisk === true,
    risk: typeof d.risk === "boolean" ? d.risk : null,
    lastRarity,
    pause: typeof paused.at === "number" && typeof paused.leftMs === "number" && paused.leftMs > 0
      ? { at: paused.at, leftMs: paused.leftMs } : null,
    pauses: Array.isArray(d.pauses) ? d.pauses.flatMap((item) => {
      const pause = rec(item);
      return typeof pause.from === "number" && typeof pause.to === "number" && pause.to >= pause.from
        ? [{ from: pause.from, to: pause.to }] : [];
    }) : [],
    choosingOpponent: d.choosingOpponent === true,
    opponent: typeof d.opponent === "string" && ID.test(d.opponent) ? d.opponent : null,
    lastOpponents: Object.fromEntries(teamValues(d.lastOpponents).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && ID.test(entry[1]))),
    battleTally: d.battleTally == null ? null : numbers(d.battleTally),
    buzz: d.buzz == null ? null : parseBuzz(d.buzz),
    judged: decision === "accepted" || decision === "rejected" || decision === "skipped" || decision === "removed"
      ? { decision, earned: Math.max(0, num(judged.earned, 0)), extra: judged.extra === true,
        ...(judged.scores == null ? {} : { scores: numbers(judged.scores) }),
        ...(judged.votes == null ? {} : { votes: numbers(judged.votes) }),
        ...(Array.isArray(judged.usedEffects) ? { usedEffects: judged.usedEffects.filter(
          (id): id is number => Number.isSafeInteger(id) && id > 0).slice(0, LIMITS.maxRounds * MAX_TEAMS * 2) } : {}) } : null,
    before: Object.keys(before).length > 0 ? before : null,
  };
}

/** Шагов у игры нет заранее (ходы и доп. вращения добавляют шаги): номинально пусто, как в «Правде или действии». */
export function rouletteSteps(): Step[] {
  return [];
}

/** Очки пишет сама игра прибавкой при итоге хода (п. 1). */
export function score(): ScoreDelta[] {
  return [];
}

// ------------------------------------------------------------------ выбор тем (шаг 0)

export interface ThemesAnswer {
  themes: string[];
  confirmed: boolean;
}

/** Сколько тем выбирает команда: по правилам игры, но не больше, чем есть в каталоге (Р-5). */
export function themesNeeded(content: RouletteContent): number {
  return Math.max(1, Math.min(content.themesPerTeam, catalogThemes(content).length));
}

/** Ответ капитана на шаге выбора тем: только темы каталога, без повторов, не больше разрешённого (Р-5). */
export function parseThemesAnswer(value: unknown, content: RouletteContent): ThemesAnswer | null {
  const v = rec(value);
  if (!Array.isArray(v.themes)) return null;
  const catalog = new Set(catalogThemes(content).map((t) => t.id));
  const themes = ids(v.themes, LIMITS.themes)
    .filter((id) => catalog.has(id))
    .slice(0, themesNeeded(content));
  // Порядок — как в каталоге: один и тот же выбор не выглядит «изменённым» из-за порядка касаний.
  return { themes: cleanThemes(content, themes), confirmed: v.confirmed === true };
}

/** Темы в порядке каталога (только из каталога, не больше нужного). */
function cleanThemes(content: RouletteContent, themes: readonly string[]): string[] {
  const chosen = new Set(themes);
  return catalogThemes(content)
    .filter((t) => chosen.has(t.id))
    .map((t) => t.id)
    .slice(0, themesNeeded(content));
}

/**
 * Выбор каждой команды сейчас: выбор ведущего или ответ капитана — что позже (Р-6). Подтверждённый ответ с нужным
 * числом тем — выбор капитана; более поздний неподтверждённый («Изменить») снимает готовность команды.
 */
export function effectiveChoices(content: RouletteContent, r: RouletteResult, answers: readonly Answer[], step = 0): Record<string, ThemeChoice> {
  const out: Record<string, ThemeChoice> = { ...r.choices };
  const need = themesNeeded(content);
  const latest = new Map<string, Answer>();
  for (const a of answers) {
    if (a.step !== step) continue;
    const prev = latest.get(a.pid);
    if (!prev || (a.submittedAt ?? 0) >= (prev.submittedAt ?? 0)) latest.set(a.pid, a);
  }
  for (const [pid, a] of latest) {
    const at = a.submittedAt ?? 0;
    const current = out[pid];
    if (current && at <= current.at) continue;
    const parsed = parseThemesAnswer(a.value, content);
    if (!parsed) continue;
    out[pid] = { themes: parsed.confirmed && parsed.themes.length === need ? parsed.themes : [], by: "captain", at };
  }
  return out;
}

/** Команда готова: у неё есть выбор тем. */
export function isReady(choice: ThemeChoice | undefined): choice is ThemeChoice & { readonly ready: true } {
  return choice !== undefined && choice.themes.length > 0;
}

/** Сколько команд очереди готовы — счётчик «Ответили» (ownAnswered; команды сверх восьми не считаются, Р-8). */
export function readyCount(choices: Record<string, ThemeChoice>, queue: readonly string[]): number {
  return queue.filter((pid) => isReady(choices[pid])).length;
}

/**
 * Кандидаты в очередь: команды по времени входа, потом команды таблицы без телефона (добавлены вручную) — в порядке
 * таблицы. Только те, кто в таблице или ещё будет внесён пультом (новая команда).
 */
export function teamCandidates(session: Session, participants: readonly Participant[]): string[] {
  const joined = [...scoringParticipants([...participants], "teams")].sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0) || a.id.localeCompare(b.id)).map((p) => p.id);
  const boardTeams = Object.entries(session.leaderboard).filter(([, entry]) => entry.kind === "team").map(([id]) => id);
  return [...new Set([...joined, ...boardTeams])];
}

/** Сохраняем очередь сессии, чтобы неполный или запоздавший поток участников не менял состав колеса. */
function orderedCandidates(session: Session, participants: readonly Participant[], previous: readonly string[]): string[] {
  const candidates = teamCandidates(session, participants);
  const present = new Set(candidates);
  const kept = new Set(previous.filter((id) => present.has(id)));
  return [...kept, ...candidates.filter((id) => !kept.has(id))];
}

export interface ThemesStatus {
  /** Очередь: первые 8 команд (Р-8). */
  queue: string[];
  /** Команды сверх восьми — в игру не попадут. */
  overflow: string[];
  /** Команды очереди без выбора. */
  missing: string[];
  sectors: string[];
  /** Почему «К колесу» недоступно; пусто — можно. */
  problems: string[];
}

/** Секторы — объединение тем команд очереди и тем ведущего, без повторов, в порядке каталога (Р-9). */
export function sectorsOf(content: RouletteContent, choices: Record<string, ThemeChoice>, queue: readonly string[], added: readonly string[]): string[] {
  const chosen = new Set<string>(added);
  for (const pid of queue) for (const t of choices[pid]?.themes ?? []) chosen.add(t);
  return catalogThemes(content)
    .filter((t) => chosen.has(t.id))
    .map((t) => t.id);
}

export function themesStatus(content: RouletteContent, session: Session, participants: readonly Participant[], choices: Record<string, ThemeChoice>, added: readonly string[]): ThemesStatus {
  const all = orderedCandidates(session, participants, parseRouletteResult(session.state.result).queue);
  const queue = all.slice(0, MAX_TEAMS);
  const overflow = all.slice(MAX_TEAMS);
  const missing = queue.filter((pid) => !isReady(choices[pid]));
  const sectors = sectorsOf(content, choices, queue, added);
  const problems: string[] = [];
  if (queue.length < MIN_TEAMS) problems.push("Нужно хотя бы " + MIN_TEAMS + " команды.");
  if (missing.length > 0) problems.push("Ещё не выбрали темы: " + missing.length + ".");
  if (sectors.length < LIMITS.minThemes) problems.push("В колесе " + sectors.length + " из " + LIMITS.minThemes + " тем — добавьте темы из каталога.");
  return { queue, overflow, missing, sectors, problems };
}

/** Шаг выбора тем открыт. */
export function onThemes(session: Session): boolean {
  const r = parseRouletteResult(session.state.result);
  return session.state.phase === "playing" && session.state.step === 0 && session.state.stage === "question" && r.mode === "themes";
}

/** «Открыть выбор тем»: команды в таблицу, шаг 0 — приём ответов без таймера, ответ можно менять. */
export function openThemes(session: Session, participants: Participant[]): SessionChange {
  const queue = teamCandidates(session, participants).slice(0, MAX_TEAMS);
  return {
    leaderboard: leaderboardAdditions(session.leaderboard, participants, "teams"),
    state: { step: 0, stage: "question", startedAt: "server", timeLimit: null, revealed: false, answered: 0, result: themesResult({}, [], queue) },
    expect: { phase: "playing", step: 0, stage: "ready" },
  };
}

function themesResult(choices: Record<string, ThemeChoice>, added: readonly string[], queue: readonly string[]): Record<string, unknown> {
  return { mode: "themes", changeable: true, choices, added: [...added], queue: [...queue] };
}

/** Запись шага выбора тем: выбор, темы ведущего, очередь и счётчик; отпечаток итогов — второй пульт не затрёт. */
function themesChange(session: Session, participants: readonly Participant[], choices: Record<string, ThemeChoice>, added: readonly string[]): SessionChange {
  const queue = orderedCandidates(session, participants, parseRouletteResult(session.state.result).queue).slice(0, MAX_TEAMS);
  return {
    state: { answered: readyCount(choices, queue), result: themesResult(choices, added, queue) },
    expect: { phase: "playing", step: 0, stage: "question", result: resultKey(session.state.result) },
  };
}

/**
 * Пульт переносит выбор капитанов в сессию (экран и телефоны видят только её) и пишет счётчик «Ответили» (ownAnswered).
 * null — писать нечего.
 */
export function syncThemes(session: Session, content: RouletteContent, participants: readonly Participant[], answers: readonly Answer[]): SessionChange | null {
  if (!onThemes(session)) return null;
  const r = parseRouletteResult(session.state.result);
  const change = themesChange(session, participants, effectiveChoices(content, r, answers), r.added);
  if (resultKey(change.state?.result) === resultKey(session.state.result) && change.state?.answered === session.state.answered) return null;
  return change;
}

/** Последнее время ответа команды на шаге выбора тем, которое видит пульт. */
function lastAnswerAt(answers: readonly Answer[], pid: string): number {
  return answers.filter((a) => a.step === 0 && a.pid === pid).reduce((m, a) => Math.max(m, a.submittedAt ?? 0), 0);
}

/**
 * Ведущий выбирает темы за команду (Р-6); пустой список — снять выбор. Снятие хранится записью с отметкой времени:
 * подтверждённый раньше ответ капитана готовность не вернёт, вернёт только новый ответ.
 */
export function hostChoose(session: Session, content: RouletteContent, participants: readonly Participant[], answers: readonly Answer[], team: string, themes: readonly string[]): SessionChange | null {
  if (!onThemes(session)) return null;
  const r = parseRouletteResult(session.state.result);
  const choices = { ...effectiveChoices(content, r, answers) };
  const at = Math.max(lastAnswerAt(answers, team), choices[team]?.at ?? 0);
  choices[team] = { themes: cleanThemes(content, themes), by: "host", at };
  return themesChange(session, participants, choices, r.added);
}

/** Ведущий добавляет (on) или убирает тему колеса сверх выбора команд (Р-7). Уже так — null (повтор не переключит обратно). */
export function hostSetAdded(session: Session, content: RouletteContent, participants: readonly Participant[], answers: readonly Answer[], themeId: string, on: boolean): SessionChange | null {
  if (!onThemes(session)) return null;
  const r = parseRouletteResult(session.state.result);
  if (!catalogThemes(content).some((t) => t.id === themeId)) return null;
  if (r.added.includes(themeId) === on) return null;
  const added = on ? [...r.added, themeId] : r.added.filter((t) => t !== themeId);
  return themesChange(session, participants, effectiveChoices(content, r, answers), added);
}

export type WheelPlan = { ok: true; change: SessionChange; status: ThemesStatus } | { ok: false; problems: string[]; status: ThemesStatus | null };

/**
 * «К колесу» по свежему списку ответов (О-8): секторы и очередь фиксируются до конца игры (Р-9), ходит первая команда
 * очереди. Запись несёт отметку списка ответов шага выбора тем и отпечаток итогов (выбор ведущего и его темы со
 * второго пульта — не ответы): пришёл или сменился ответ или выбор — сервер ответит 409, пульт перечитает (Р-7).
 */
export function planWheel(session: Session, content: RouletteContent, participants: Participant[], fresh: readonly Answer[]): WheelPlan {
  if (!onThemes(session)) return { ok: false, problems: ["Выбор тем уже закрыт."], status: null };
  const r = parseRouletteResult(session.state.result);
  const choices = effectiveChoices(content, r, fresh);
  const status = themesStatus(content, session, participants, choices, r.added);
  if (status.problems.length > 0) return { ok: false, problems: status.problems, status };
  const first = status.queue[0] as string;
  // Все записи выбора, в том числе «не готова»: после «Назад к выбору тем» старый ответ не вернёт снятый выбор.
  const result: Omit<RouletteResult, "queue"> = {
    mode: "spin",
    changeable: false,
    choices,
    added: r.added,
    sectors: status.sectors,
    order: status.queue,
    played: {},
    log: [],
    effects: [],
    turn: { n: 1, round: 1, team: first, extra: false },
    spin: null,
    lastRarity: {},
    before: null,
  };
  return {
    ok: true,
    status,
    change: {
      leaderboard: leaderboardAdditions(session.leaderboard, participants, "teams"),
      state: { step: 1, stage: "question", startedAt: "server", timeLimit: null, revealed: false, answered: 0, result },
      expect: { phase: "playing", step: 0, stage: "question", result: resultKey(session.state.result), answers: answersMark(0, fresh) },
    },
  };
}

export interface RouletteBack {
  change: SessionChange;
  /** Стереть ответы покидаемого шага — только после записи шага назад (Р-43, Н-3). */
  clearAnswers?: number;
}

/**
 * «Назад» с первого хода к выбору тем — только пока не было ни одного вращения (Р-42). Выбор команд и темы ведущего
 * остаются; ответы шага выбора тем не стираются никогда (Р-43).
 */
export function backToThemes(session: Session, participants: readonly Participant[]): RouletteBack | null {
  const { phase, step, stage } = session.state;
  const r = parseRouletteResult(session.state.result);
  if (phase !== "playing" || step !== 1 || stage !== "question" || r.mode !== "spin" || r.spin || r.turn?.n !== 1 || r.turn.extra) return null;
  if (Object.values(r.played).some((list) => list.length > 0)) return null;
  const queue = orderedCandidates(session, participants, r.order).slice(0, MAX_TEAMS);
  return {
    change: {
      state: { step: 0, stage: "question", startedAt: null, timeLimit: null, revealed: false, answered: readyCount(r.choices, queue), result: themesResult(r.choices, r.added, queue) },
      expect: { phase: "playing", step: 1, stage: "question", result: resultKey(session.state.result) },
    },
    clearAnswers: 1,
  };
}

/**
 * Очередь с опоздавшими: команды, которых нет в очереди, встают в конец (Р-10), пока в очереди меньше восьми (Р-8);
 * убранные из таблицы команды из очереди выпадают.
 */
export function queueWithLate(order: readonly string[], session: Session, participants: readonly Participant[]): string[] {
  const kept = order.filter((pid) => session.leaderboard[pid]?.kind === "team");
  const late = teamCandidates(session, participants).filter((pid) => !order.includes(pid) && session.leaderboard[pid]?.kind === "team");
  return [...kept, ...late].slice(0, Math.max(MAX_TEAMS, kept.length));
}

export type RouletteAction = "openThemes" | "toWheel" | "spin" | "other";

/** Главная кнопка пульта на этом этапе. */
export function rouletteAction(session: Session): RouletteAction {
  const { stage, step } = session.state;
  const r = parseRouletteResult(session.state.result);
  if (stage === "ready" && step === 0 && r.mode === "themes") return "openThemes";
  if (onThemes(session)) return "toWheel";
  if (stage === "question" && r.mode === "spin") return "spin";
  return "other";
}
