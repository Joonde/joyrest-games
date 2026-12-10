import { DAY_MINUTES, todayMoscow } from "./calendar";
import { eventSpan } from "./events";
import type { Profession } from "./professions";

export const TEAM_STATUS = {
  free: "Свободен", booked: "Есть мероприятие", busy: "Недоступен", unknown: "Доступность не определена",
} as const;

export type TeamStatus = keyof typeof TEAM_STATUS;
export interface TeamInterval { day: string; start: number; end: number }
export interface PersonalInterval extends TeamInterval { kind: "free" | "busy" | "booked" }
export interface MemberStatus {
  status: TeamStatus;
  current: boolean;
  conflict: boolean;
  events: TeamInterval[];
}
export interface TeamStatusRow extends MemberStatus {
  uid: string;
  name: string;
  avatar: string | null;
  profession: Profession;
  owner: boolean;
}

export function memberStatus(personal: readonly PersonalInterval[], events: readonly TeamInterval[], now: number): MemberStatus {
  const today = eventSpan({ day: todayMoscow(now), start: 0, end: DAY_MINUTES });
  const hitsNow = (span: ReturnType<typeof eventSpan>) => !!span && span.from <= now && now < span.to;
  const overlaps = (a: ReturnType<typeof eventSpan>, b: ReturnType<typeof eventSpan>) => !!a && !!b && a.from < b.to && b.from < a.to;
  const dayEvents = events.filter((event) => overlaps(eventSpan(event), today));
  const blocked = personal.filter((entry) => entry.kind === "busy").map(eventSpan);
  const current = dayEvents.some((event) => hitsNow(eventSpan(event)));
  const conflict = dayEvents.some((event) => blocked.some((span) => overlaps(span, eventSpan(event))));
  const busyNow = blocked.some(hitsNow) || personal.some((entry) => entry.kind === "booked" && hitsNow(eventSpan(entry)));
  const freeNow = personal.some((entry) => entry.kind === "free" && hitsNow(eventSpan(entry)));
  const status = dayEvents.length ? "booked" : busyNow ? "busy" : freeNow ? "free" : "unknown";
  return { status, current, conflict, events: dayEvents };
}
