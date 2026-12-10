import { DAY_MINUTES, todayMoscow } from "./calendar";
import { eventSpan } from "./events";
import type { Profession } from "./professions";

export const TEAM_STATUS = {
  free: "Свободен", booked: "Есть мероприятие", busy: "Недоступен", unknown: "Доступность не определена",
} as const;

export type TeamStatus = keyof typeof TEAM_STATUS;
export interface TeamInterval { day: string; start: number; end: number }
export interface TeamEventInterval extends TeamInterval { completed?: true }
export interface PersonalInterval extends TeamInterval { kind: "free" | "busy" | "booked" }
export interface MemberStatus {
  status: TeamStatus;
  availabilityNow: Exclude<TeamStatus, "booked">;
  current: boolean;
  reservedNow: boolean;
  conflict: boolean;
  events: TeamEventInterval[];
  reservations: TeamInterval[];
  currentBlock: (TeamInterval & { kind: "busy" | "booked" }) | null;
}
export interface TeamStatusRow extends MemberStatus {
  uid: string;
  name: string;
  avatar: string | null;
  profession: Profession;
  owner: boolean;
}

export function memberStatus(personal: readonly PersonalInterval[], events: readonly TeamEventInterval[], now: number, pending: readonly TeamInterval[] = []): MemberStatus {
  const today = eventSpan({ day: todayMoscow(now), start: 0, end: DAY_MINUTES });
  const hitsNow = (span: ReturnType<typeof eventSpan>) => !!span && span.from <= now && now < span.to;
  const overlaps = (a: ReturnType<typeof eventSpan>, b: ReturnType<typeof eventSpan>) => !!a && !!b && a.from < b.to && b.from < a.to;
  const dayEvents = events.filter((event) => overlaps(eventSpan(event), today));
  const reservations = pending.filter((event) => {
    const span = eventSpan(event);
    return !!span && span.to > now && overlaps(span, today);
  });
  const blocked = personal.filter((entry) => entry.kind === "busy").map(eventSpan);
  const liveEvents = dayEvents.filter((event) => !event.completed);
  const current = liveEvents.some((event) => hitsNow(eventSpan(event)));
  const reservedNow = reservations.some((event) => hitsNow(eventSpan(event)));
  const conflict = [...liveEvents, ...reservations].some((event) => blocked.some((span) => overlaps(span, eventSpan(event))));
  const block = personal.find((entry) => entry.kind === "busy" && hitsNow(eventSpan(entry)))
    ?? personal.find((entry) => entry.kind === "booked" && hitsNow(eventSpan(entry)));
  const currentBlock = block && block.kind !== "free" ? { day: block.day, start: block.start, end: block.end, kind: block.kind } : null;
  const busyNow = current || reservedNow || currentBlock !== null;
  const freeNow = personal.some((entry) => entry.kind === "free" && hitsNow(eventSpan(entry)));
  const availabilityNow = busyNow ? "busy" : freeNow ? "free" : "unknown";
  return { status: dayEvents.length ? "booked" : availabilityNow, availabilityNow, current, reservedNow, conflict, events: dayEvents, reservations, currentBlock };
}
