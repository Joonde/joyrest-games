/**
 * Ночная уборка своего сервера (PR 4.2, CLAUDE.md, «Медиа»):
 * - файлы картинок без ссылок в таблице media старше 7 дней (удалили картинку или игру;
 *   свежие не трогаем — их может как раз записывать загрузка);
 * - недописанные временные файлы картинок старше суток;
 * - то же для музыки (MEDIA_DIR/audio, ссылки — таблица tracks) и карточек ведущих
 *   (MEDIA_DIR/profile, ссылки — users.avatar_sha и cover_sha), фото и меню площадок
 *   (MEDIA_DIR/venues, ссылки — venues.files и фото в предложениях клиентам);
 * - устройства гостей старше 180 дней (их cookie уже истекла).
 * Сессии старше 30 дней убирает admin при входе в /admin (`POST /api/sessions/cleanup`).
 */
import { cleanupHostNotices } from "./notices";
import { cleanupActivity } from "./activity";
import { brandLogosInUse } from "./branding";
import { deckPagesInUse } from "./decks";
import { drawingsInUse } from "./drawings";
import { readdir, stat, unlink } from "node:fs/promises";
import { promoteLibraryTracks } from "./libraryTracks";
import { join } from "node:path";
import type { Sql } from "postgres";
import { retentionCutoff } from "../../src/core/retention";
import { expireSessions } from "./live";
import { cleanupVideos } from "./videos";

const DAY_MS = 24 * 60 * 60_000;
export const MEDIA_ORPHAN_DAYS = 7;
export const DEVICE_DAYS = 180;
const FILE = /^[0-9a-f]{64}$/;
const TEMP = /^[0-9a-f]{64}\.[0-9a-f]+\.tmp$/;

/** Удаляет файлы картинок без ссылок; возвращает число удалённых. */
export async function cleanupMedia(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const referenced = new Set((await sql<{ sha256: string }[]>`select distinct sha256 from media`).map((r) => r.sha256));
  return removeOrphans(dir, referenced, now);
}

/** Удаляет файлы музыки без ссылок в tracks (папка audio может ещё не существовать). */
export async function cleanupAudio(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const audio = join(dir, "audio");
  const info = await stat(audio).catch(() => null);
  if (!info?.isDirectory()) return 0;
  const rows = await sql<{ sha256: string }[]>`select distinct sha256 from tracks where sha256 is not null`;
  return removeOrphans(audio, new Set(rows.map((r) => r.sha256)), now);
}

/** Удаляет файлы фотоотчётов мероприятий без ссылок в event_photos. */
export async function cleanupPhotos(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const photos = join(dir, "photos");
  const info = await stat(photos).catch(() => null);
  if (!info?.isDirectory()) return 0;
  const rows = await sql<{ sha256: string }[]>`select distinct sha256 from event_photos`;
  return removeOrphans(photos, new Set(rows.map((r) => r.sha256)), now);
}

/** Логотипы заказчиков (MEDIA_DIR/brand) без ссылок в сохранённых оформлениях и сессиях. */
export async function cleanupBrandLogos(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const brand = join(dir, "brand");
  const info = await stat(brand).catch(() => null);
  if (!info?.isDirectory()) return 0;
  return removeOrphans(brand, await brandLogosInUse(sql), now);
}

/** Страницы показов (MEDIA_DIR/slides) без ссылок в показах и на слайдах сессий. */
export async function cleanupDeckPages(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const slides = join(dir, "slides");
  const info = await stat(slides).catch(() => null);
  if (!info?.isDirectory()) return 0;
  return removeOrphans(slides, await deckPagesInUse(sql), now);
}

/** Рисунки гостей «Аквариума и Ёлки» (MEDIA_DIR/drawings) без ссылок в сессиях. */
export async function cleanupDrawings(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const drawings = join(dir, "drawings");
  const info = await stat(drawings).catch(() => null);
  if (!info?.isDirectory()) return 0;
  return removeOrphans(drawings, await drawingsInUse(sql), now);
}

/** Удаляет аватарки и обложки, которые ведущие заменили или убрали. */
export async function cleanupProfiles(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const profile = join(dir, "profile");
  const info = await stat(profile).catch(() => null);
  if (!info?.isDirectory()) return 0;
  const rows = await sql<{ sha256: string }[]>`
    select avatar_sha as sha256 from users where avatar_sha is not null
    union select cover_sha from users where cover_sha is not null`;
  return removeOrphans(profile, new Set(rows.map((r) => r.sha256)), now);
}

/**
 * Фото и меню площадок (MEDIA_DIR/venues): без ссылок в анкетах и в отправленных предложениях
 * (клиент открывает фото по ссылке и после удаления площадки из базы).
 */
export async function cleanupVenueFiles(sql: Sql, dir: string, now: number = Date.now()): Promise<number> {
  const venues = join(dir, "venues");
  const info = await stat(venues).catch(() => null);
  if (!info?.isDirectory()) return 0;
  const rows = await sql<{ sha256: string }[]>`
    select distinct f->>'sha' as sha256 from venues, jsonb_array_elements(files) f
    union select distinct p #>> '{}' from venue_offers, jsonb_array_elements(data->'items') i, jsonb_array_elements(i->'photos') p`;
  return removeOrphans(venues, new Set(rows.map((r) => r.sha256)), now);
}

async function removeOrphans(dir: string, referenced: Set<string>, now: number): Promise<number> {
  const names = await readdir(dir);
  let removed = 0;
  for (const name of names) {
    const isFile = FILE.test(name);
    if (!isFile && !TEMP.test(name)) continue;
    if (isFile && referenced.has(name)) continue;
    const path = join(dir, name);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) continue;
    const maxAge = isFile ? MEDIA_ORPHAN_DAYS * DAY_MS : DAY_MS;
    if (now - info.mtimeMs < maxAge) continue;
    await unlink(path).catch(() => undefined);
    removed += 1;
  }
  return removed;
}

/** Удаляет устройства гостей, чья cookie (180 дней) уже истекла. */
export async function cleanupDevices(sql: Sql, now: number = Date.now()): Promise<number> {
  const rows = await sql`delete from devices where created_at < ${new Date(now - DEVICE_DAYS * DAY_MS)} returning id`;
  return rows.length;
}

/**
 * Сроки хранения данных людей (политика `public/privacy.html`, раздел 3; решение владельца 15 октября 2026):
 * не дольше 3 лет. Клиенты без обращений 3 года и заявки на подбор, не менявшиеся 3 года, удаляются; в
 * мероприятиях старше 3 лет стираются имя и телефон клиента (мероприятие остаётся для итогов); итоги игр
 * (имена гостей и баллы) старше 3 лет удаляются.
 */
export const PERSONAL_DATA_DAYS = 3 * 365;

export async function cleanupPersonalData(sql: Sql, now: number = Date.now()): Promise<{ clients: number; requests: number; events: number; results: number }> {
  const cutoff = new Date(now - PERSONAL_DATA_DAYS * DAY_MS);
  const clients = await sql`delete from clients where last_contact_at < ${cutoff} returning id`;
  const requests = await sql`delete from venue_requests where greatest(created_at, updated_at) < ${cutoff} returning id`;
  const events = await sql`update events set client_name = '', client_phone = '', client_contact = '', updated_at = now()
    where ends_at < ${cutoff} and (client_name <> '' or client_phone <> '' or client_contact <> '') returning id`;
  const results = await sql`delete from results where coalesce(played_at, saved_at) < ${cutoff} returning id`;
  return { clients: clients.length, requests: requests.length, events: events.length, results: results.length };
}

interface Log {
  info: (data: object, message: string) => void;
  warn: (data: object, message: string) => void;
}

/** Раз в сутки (первый раз — через 10 минут после запуска). Таймеры не держат процесс. */
export function scheduleCleanup(sql: Sql, mediaDir: string | null, log: Log, intervalMs = DAY_MS): () => void {
  const run = async () => {
    let activity = 0;
    try {
      activity = await cleanupActivity(sql);
    } catch (error) {
      log.warn({ reason: error instanceof Error ? error.name : "unknown" }, "activity cleanup failed");
    }
    try {
      // Треки игр библиотеки — в общую музыку (до уборки файлов: файл остаётся у общей копии).
      const libraryGames = await promoteLibraryTracks(sql);
      const files = mediaDir ? (await cleanupMedia(sql, mediaDir)) + (await cleanupAudio(sql, mediaDir)) + (await cleanupProfiles(sql, mediaDir)) + (await cleanupVenueFiles(sql, mediaDir)) + (await cleanupVideos(sql, mediaDir)) + (await cleanupPhotos(sql, mediaDir)) + (await cleanupBrandLogos(sql, mediaDir)) + (await cleanupDeckPages(sql, mediaDir)) + (await cleanupDrawings(sql, mediaDir)) : 0;
      const devices = await cleanupDevices(sql);
      // Старые сессии (30 дней) — каждую ночь, не дожидаясь входа владельца; итоги остаются в истории.
      let sessions = 0;
      for (let round = 0; round < 20; round++) {
        const report = await expireSessions(sql, new Date(retentionCutoff(Date.now())));
        sessions += report.deleted;
        if (!report.more) break;
      }
      const personal = await cleanupPersonalData(sql);
      const hostNotices = await cleanupHostNotices(sql);
      log.info({ files, devices, sessions, libraryGames, personal, hostNotices, activity }, "cleanup");
    } catch (error) {
      // Таблиц ещё нет (миграции не прошли) или нет папки — попробуем завтра.
      log.warn({ reason: error instanceof Error ? error.name : "unknown" }, "cleanup failed");
    }
  };
  const first = setTimeout(() => void run(), 10 * 60_000);
  const every = setInterval(() => void run(), intervalMs);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
