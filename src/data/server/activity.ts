import type { ActivityRepository } from "../contracts";
import { api } from "./api";

export const serverActivityRepository: ActivityRepository = {
  load: (filters) => api("GET", `/api/activity?${filters}`),
};
