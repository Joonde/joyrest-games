import type { SuggestionValue, TeamSuggestions } from "../../core/teamSuggestions";
import type { TeamSuggestionsRepository } from "../contracts";
import { api } from "./api";
import { openStream } from "./stream";

export const serverTeamSuggestionsRepository: TeamSuggestionsRepository = {
  async submit(sessionId, step, startedAt, value) {
    await api("POST", `/api/sessions/${encodeURIComponent(sessionId)}/suggestions`, { step, startedAt, value });
  },
  async getOwn(sessionId, step) {
    const result = await api<{ value: SuggestionValue | null }>("GET", `/api/sessions/${encodeURIComponent(sessionId)}/suggestions/${step}/me`);
    return result.value;
  },
  watch(sessionId, step, teamId, onValue, onError) {
    const id = encodeURIComponent(sessionId);
    const team = teamId === null ? null : encodeURIComponent(teamId);
    const path = `/api/sessions/${id}${team === null ? "" : `/teams/${team}`}/suggestions/${step}`;
    let stopped = false;
    let request = 0;
    const poll = async () => {
      const asked = ++request;
      const value = await api<TeamSuggestions>("GET", path);
      if (!stopped && asked === request) onValue(value);
    };
    const close = openStream({
      url: `/api/stream/suggestions/${id}${team === null ? "" : `/${team}`}/${step}`,
      poll,
      onEvent: () => void poll().catch((error) => {
        if (!stopped) onError(error instanceof Error ? error : new Error(String(error)));
      }),
      onError,
    });
    return () => {
      stopped = true;
      close();
    };
  },
};
