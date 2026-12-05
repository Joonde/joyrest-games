/** Колокольчик уведомлений студии на своём сервере: `/api/notices` (CLAUDE.md, раздел 3, «Уведомления в студии»). */
import type { NoticesRepository } from "../contracts";
import type { Notice, NoticesState } from "../types";
import { api, asRecord, asText } from "./api";

function parseNotice(value: unknown): Notice {
  const d = asRecord(value);
  return {
    id: asText(d.id),
    clientId: asText(d.clientId),
    ...(asText(d.eventId) ? { eventId: asText(d.eventId) } : {}),
    kind: d.kind === "waiting" ? "waiting" : d.kind === "event" ? "event" : d.kind === "client" ? "client" : "new",
    title: asText(d.title),
    name: asText(d.name),
    line: asText(d.line),
    at: typeof d.at === "number" ? d.at : 0,
    unread: d.unread === true,
  };
}

function parseItems(values: unknown): Notice[] {
  return (Array.isArray(values) ? values : []).map(parseNotice).filter((n) => n.id && (n.clientId || n.eventId || n.kind === "client"));
}

function parseState(value: unknown): NoticesState {
  const d = asRecord(value);
  const items = parseItems(d.items);
  return { unread: typeof d.unread === "number" ? d.unread : items.filter((n) => n.unread).length, items, hidden: parseItems(d.hidden) };
}

export const serverNoticesRepository: NoticesRepository = {
  async load() {
    return parseState(await api("GET", "/api/notices"));
  },
  async markSeen() {
    await api("POST", "/api/notices/seen", {});
  },
  async setHidden({ id, at }, hidden) {
    return parseState(await api("POST", "/api/notices/hidden", { id, at, hidden }));
  },
};
