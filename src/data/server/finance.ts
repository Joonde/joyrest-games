import type { FinanceRepository } from "../contracts";
import { api } from "./api";

const base = "/api/finance";
const draft = (id: string) => `${base}/drafts/${encodeURIComponent(id)}`;

export const serverFinanceRepository: FinanceRepository = {
  context: () => api("GET", `${base}/context`),
  async events(q) {
    return (await api<{ events: Awaited<ReturnType<FinanceRepository["events"]>> }>("GET", `${base}/events?q=${encodeURIComponent(q)}`)).events;
  },
  event: (id) => api("GET", `${base}/events/${encodeURIComponent(id)}`),
  async quotes(selections) {
    return (await api<{ quotes: Awaited<ReturnType<FinanceRepository["quotes"]>> }>("POST", `${base}/quotes`, { selections })).quotes;
  },
  list: (q, skip) => api("GET", `${base}/drafts?q=${encodeURIComponent(q)}&skip=${skip}`),
  get: (id) => api("GET", draft(id)),
  save: (id, revision, data, status) => api("PUT", draft(id), { revision, data, status }),
  async remove(id, revision) {
    await api("DELETE", `${draft(id)}?revision=${revision}`);
  },
};
